import { Response } from "express";
import { AuthRequest } from "../types/AuthRequest";
import Message from "../models/Message";
import User from "../models/User";
import { getServerError } from "../utils/serverError";
import { userSocketIds } from "../socket/services/userSocketIds";
import mongoose from "mongoose";
import redisConnect from "../config/redis_connect";
import { userInfoCacheKey } from "../utils/userInfoCacheKey";
import Contacts from "../models/Contacts";
import Conversation from "../models/Conversation";
import ChatTimer from "../models/ChatTimer";
import { chatTimerKey, visibleAt } from "../socket/services/messageExpiry";
import { parseChatPage, encodeChatCursor } from "./chatPagination";

const libraryViews = new Set(["media", "links", "docs", "starred", "pinned", "search"]);

export const getChat = async (req: AuthRequest, res: Response) => {
  try {
    const { id } = req.params;
    const page = parseChatPage(req.query.limit, req.query.cursor);
    const view = req.query.view;
    const query = req.query.q;
    if (typeof id !== "string" || !mongoose.isObjectIdOrHexString(id) || !page ||
      (view !== undefined && (typeof view !== "string" || !libraryViews.has(view))) ||
      (view === "search" && (typeof query !== "string" || !query.trim() || query.length > 100))) {
      return res.status(400).json({ message: "Invalid chat ID or pagination parameters" });
    }
    const { limit, cursor } = page;
    let user = null;
    const getUser = await redisConnect.get(userInfoCacheKey(String(id)));
    if (getUser) {
      user = JSON.parse(getUser);
    } else {
      const userDetail = await User.findById(id)
        .select("name pic banner phone phoneCode fullPhone bio lastSeen")
        .lean();
      if (userDetail) {
        user = userDetail;
        await redisConnect.set(
          userInfoCacheKey(userDetail._id.toString()),
          JSON.stringify(userDetail),
          "EX",
          24 * 60 * 60,
        );
      }
    }
    if (!user) {
      const contact = !cursor && !view && await Contacts.findOne({ _id: id, userId: req.user!._id })
        .select("name fullPhone").lean();
      if (contact) {
        user = await User.findOne({ fullPhone: contact.fullPhone })
          .select("name pic banner phone phoneCode fullPhone bio lastSeen").lean();
      }
      if (!user) {
        return res.status(404).json({
          message: "No such user found",
          invite: true,
          inviteContact: contact ? { name: contact.name, fullPhone: contact.fullPhone } : null,
        });
      }
    }

    const currentUserId = new mongoose.Types.ObjectId(req.user?._id);
    const targetId = new mongoose.Types.ObjectId(user._id);
    const presence = !cursor && !view && !userSocketIds.has(String(targetId))
      ? User.findById(targetId).select("lastSeen").lean()
      : null;
    const timer = cursor || view ? null : ChatTimer.findById(chatTimerKey(String(currentUserId), String(targetId)))
      .select("seconds updatedAt").lean();
    const savedContact = cursor || view ? null : Contacts.findOne({
      userId: currentUserId,
      fullPhone: user.fullPhone,
    }).select("name").lean();
    const messagePage = Message.aggregate([
      {
        $match: {
          $and: [visibleAt(), ...(cursor?.id ? [{ $or: [
            { createdAt: { $lt: cursor.date } },
            { createdAt: cursor.date, _id: { $lt: cursor.id } },
          ] }] : [])],
          ...(cursor && !cursor.id && { createdAt: { $lte: cursor.date } }),
          deletedForEveryone: false,
          inTrash: { $nin: [currentUserId] },
          ...(view && { deletedFor: { $ne: currentUserId } }),
          ...(view === "starred" && { starred: currentUserId }),
          ...(view === "pinned" && { pinnedBy: currentUserId }),
          ...(view === "media" && { attachments: { $elemMatch: { resource_type: { $in: ["image", "video"] } } } }),
          ...(view === "docs" && { attachments: { $elemMatch: { resource_type: { $nin: ["image", "video"] } } } }),
          ...(view === "links" && { content: /https?:\/\/[^\s<>]+/i }),
          ...(view === "search" && typeof query === "string" && {
            content: new RegExp(query.trim().replace(/[.*+?^\${}()|[\]\\]/g, "\\$&"), "i"),
          }),
          $or: [
            { sender_id: currentUserId, receiver_id: targetId },
            { sender_id: targetId, receiver_id: currentUserId },
          ],
        },
      },

      {
        $sort: { createdAt: -1, _id: -1 },
      },
      {
        $limit: limit + 1,
      },
      {
        $lookup: {
          from: Message.collection.name,
          localField: "replyToId",
          foreignField: "_id",
          pipeline: [
            {
              $match: {
                deletedForEveryone: { $ne: true },
                deletedFor: { $ne: currentUserId },
                inTrash: { $ne: currentUserId },
                $and: [visibleAt()],
                $or: [
                  { sender_id: currentUserId, receiver_id: targetId },
                  { sender_id: targetId, receiver_id: currentUserId },
                ],
              },
            },
            {
              $project: {
                _id: 0,
                senderId: "$sender_id",
                content: { $ifNull: ["$content", null] },
                expiresAt: 1,
                hasAttachments: { $gt: [{ $size: { $ifNull: ["$attachments", []] } }, 0] },
              },
            },
          ],
          as: "replySource",
        },
      },
      {
        $addFields: {
          isDeletedForMe: {
            $in: [currentUserId, { $ifNull: ["$deletedFor", []] }],
          },
        },
      },
      {
        $project: {
          sender_id: 1,
          receiver_id: 1,
          seen: 1,
          createdAt: 1,
          expiresAt: 1,
          forwarded: 1,
          reactions: { $cond: ["$isDeletedForMe", [], { $ifNull: ["$reactions", []] }] },
          reactionRevision: { $ifNull: ["$reactionRevision", 0] },
          pinned: {
            $and: [
              { $not: ["$isDeletedForMe"] },
              { $in: [currentUserId, { $ifNull: ["$pinnedBy", []] }] },
            ],
          },
          replyToId: { $cond: ["$isDeletedForMe", "$$REMOVE", "$replyToId"] },
          replyPreview: { $cond: ["$isDeletedForMe", "$$REMOVE", { $arrayElemAt: ["$replySource", 0] }] },
          // Checks if currentUserId is inside the starred array
          starred: {
            $cond: {
              if: { $isArray: "$starred" },
              then: { $in: [currentUserId, "$starred"] },
              else: false,
            },
          },
          attachments: {
            $cond: {
              if: "$isDeletedForMe",
              then: [],
              else: "$attachments",
            },
          },
          content: {
            $cond: {
              if: "$isDeletedForMe",
              then: "This message was deleted",
              else: "$content",
            },
          },
          deletedFor: "$isDeletedForMe",
        },
      },
    ]);
    const [isInContact, messages, disappearing, currentPresence] = await Promise.all([savedContact, messagePage, timer, presence]);
    const isInviter = !cursor && !view && !isInContact && await Conversation.exists({
      participants: [currentUserId, targetId].sort((a, b) => String(a).localeCompare(String(b))),
      invitedBy: targetId,
      hiddenFor: { $ne: currentUserId },
    });
    const nextCursor = messages.length > limit ? encodeChatCursor(messages[limit - 1]) : null;
    if (nextCursor) messages.pop();
    messages.reverse();
    const status = userSocketIds.has(targetId.toString());
    const data = cursor || view
      ? { messages, next: nextCursor }
      : {
          _id: user._id,
          name: isInContact?.name || (isInviter ? user.name : null) || user.fullPhone,
          pic: isInContact ? user.pic : null,
          banner: isInContact ? user.banner : null,
          phone: user.phone,
          phoneCode: user.phoneCode,
          bio: user.bio,
          lastSeen: currentPresence?.lastSeen ?? user.lastSeen,
          messages,
          next: nextCursor,
          status,
          disappearing: disappearing ? { seconds: disappearing.seconds, updatedAt: disappearing.updatedAt } : undefined,
        };
    return res.status(200).json(data);
  } catch (error) {
    getServerError(res, error, "getChat");
  }
};
