import { Response } from "express";
import { AuthRequest } from "../types/AuthRequest";
import Message from "../models/Message";
import User from "../models/User";
import { getServerError } from "../utils/serverError";
import { userSocketIds } from "../socket/services/userSocketIds";
import mongoose from "mongoose";
import redisConnect from "../config/redis_connect";
import Contacts from "../models/Contacts";
import { parseChatPage, encodeChatCursor } from "./chatPagination";

export const getChat = async (req: AuthRequest, res: Response) => {
  try {
    const { id } = req.params;
    const page = parseChatPage(req.query.limit, req.query.cursor);
    if (typeof id !== "string" || !mongoose.isObjectIdOrHexString(id) || !page) {
      return res.status(400).json({ message: "Invalid chat ID or pagination parameters" });
    }
    const { limit, cursor } = page;
    let user = null;
    const getUser = await redisConnect.get(`WhatsAppUserInfo-${id}`);
    if (getUser) {
      user = JSON.parse(getUser);
    } else {
      const userDetail = await User.findById(id)
        .select("name pic banner phone phoneCode fullPhone bio lastSeen")
        .lean();
      if (userDetail) {
        user = userDetail;
        await redisConnect.set(
          `WhatsAppUserInfo-${userDetail._id.toString()}`,
          JSON.stringify(userDetail),
          "EX",
          24 * 60 * 60,
        );
      }
    }
    if (!user) {
      return res
        .status(404)
        .json({ message: "No such user found", invite: true });
    }

    const currentUserId = new mongoose.Types.ObjectId(req.user?._id);
    const targetId = new mongoose.Types.ObjectId(user._id);
    const savedContact = cursor ? null : Contacts.findOne({
      userId: currentUserId,
      fullPhone: user.fullPhone,
    }).select("name").lean();
    const messagePage = Message.aggregate([
      {
        $match: {
          ...(cursor && (cursor.id ? { $and: [{ $or: [
            { createdAt: { $lt: cursor.date } },
            { createdAt: cursor.date, _id: { $lt: cursor.id } },
          ] }] } : { createdAt: { $lte: cursor.date } })),
          deletedForEveryone: false,
          inTrash: { $nin: [currentUserId] },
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
    const [isInContact, messages] = await Promise.all([savedContact, messagePage]);
    const nextCursor = messages.length > limit ? encodeChatCursor(messages[limit - 1]) : null;
    if (nextCursor) messages.pop();
    messages.reverse();
    const status = userSocketIds.has(id);
    const data = cursor
      ? { messages, next: nextCursor }
      : {
          _id: user._id,
          name: isInContact ? isInContact.name : user.fullPhone,
          pic: isInContact ? user.pic : null,
          banner: isInContact ? user.banner : null,
          phone: user.phone,
          phoneCode: user.phoneCode,
          bio: user.bio,
          lastSeen: user.lastSeen,
          messages,
          next: nextCursor,
          status,
        };
    return res.status(200).json(data);
  } catch (error) {
    getServerError(res, error, "getChat");
  }
};
