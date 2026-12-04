import Message from "../models/Message";
import { AuthRequest } from "../types/AuthRequest";
import { Response } from "express";
import { getServerError } from "../utils/serverError";
import mongoose, { AnyBulkWriteOperation } from "mongoose";
import { io, userSocketIds } from "../server";
import Conversation from "../models/Conversation";
import { isChatBlocked } from "../socket/services/chatBlocking";
import { messageExpiry, visibleAt } from "../socket/services/messageExpiry";

function notifyMessageStar(userId: string, id: string, starred: boolean) {
  const devices = userSocketIds.get(userId);
  if (devices?.size) io.to([...devices]).emit("messageStarUpdated", { id, starred });
}

export async function setMessageStars(req: AuthRequest, res: Response) {
  const { ids, starred } = req.body ?? {};
  if (!Array.isArray(ids) || !ids.length || ids.length > 100 || typeof starred !== "boolean" ||
    ids.some((id) => typeof id !== "string" || !mongoose.isObjectIdOrHexString(id))) {
    return res.status(400).json({ message: "Invalid message selection." });
  }
  try {
    const owner = new mongoose.Types.ObjectId(req.user!._id);
    const filter = {
      _id: { $in: ids },
      $or: [{ sender_id: owner }, { receiver_id: owner }],
      deletedForEveryone: { $ne: true },
      deletedFor: { $ne: owner },
      inTrash: { $ne: owner },
      $and: [visibleAt()],
    };
    const updatedIds = await mongoose.connection.transaction(async (session) => {
      const messages = await Message.find(filter).select("_id").session(session).lean();
      await Message.updateMany(filter, starred ? { $addToSet: { starred: owner } } : { $pull: { starred: owner } }, { session, timestamps: false });
      return messages.map(({ _id }) => String(_id));
    });
    for (const id of updatedIds) notifyMessageStar(String(owner), id, starred);
    return res.json({ ids: updatedIds, starred });
  } catch (error) {
    return getServerError(res, error, "setMessageStars");
  }
}

export const sendMsg = async (req: AuthRequest, res: Response) => {
  try {
    const { receiver_id, content } = req.body;
    if (typeof receiver_id !== "string" || !mongoose.isObjectIdOrHexString(receiver_id) ||
      typeof content !== "string" || !content.trim() || content.length > 5000 ||
      await isChatBlocked(String(req.user!._id), receiver_id)) {
      return res.status(400).json({ message: "Invalid Message" });
    }
    const message = await Message.create({
      sender_id: req.user?._id,
      receiver_id,
      content,
      expiresAt: await messageExpiry(String(req.user!._id), receiver_id),
    });
    return res.status(201).json({
      _id: message._id,
      sender_id: message.sender_id,
      receiver_id: message.receiver_id,
      content: message.content,
      seen: message.seen,
      attachments: message.attachments,
    });
  } catch (error) {
    getServerError(res, error, "sendMsg Controller");
  }
}; //not using this, currently using socket to handle send message
export const startMsg = async (req: AuthRequest, res: Response) => {
  try {
    const msgId = req.params.id;
    const userId = req.user?._id;
    if (!msgId || !userId) return res.status(400).json({ status: false });
    const updateMsg = await Message.findOneAndUpdate(
      {
        _id: msgId,
        $or: [{ sender_id: userId }, { receiver_id: userId }],
        $and: [visibleAt()],
      },
      { $addToSet: { starred: userId } },
      { returnDocument: "after" },
    );
    if (!updateMsg) {
      return res
        .status(400)
        .json({ message: "Invalid operation on message", status: false });
    }
    notifyMessageStar(String(userId), String(updateMsg._id), true);
    return res.status(200).json({ status: true });
  } catch (error) {
    getServerError(res, error, "startMsg");
  }
};
export const unStartMsg = async (req: AuthRequest, res: Response) => {
  try {
    const msgId = req.params.id;
    const userId = req.user?._id;
    if (!msgId || !userId) return res.status(400).json({ status: false });
    const updateMsg = await Message.findOneAndUpdate(
      {
        _id: msgId,
        $or: [{ sender_id: userId }, { receiver_id: userId }],
        $and: [visibleAt()],
      },
      { $pull: { starred: userId } },
      { returnDocument: "after" },
    );
    if (!updateMsg) {
      return res
        .status(400)
        .json({ message: "Invalid operation on message", status: false });
    }
    notifyMessageStar(String(userId), String(updateMsg._id), false);
    return res.status(200).json({ status: true });
  } catch (error) {
    getServerError(res, error, "startMsg");
  }
};
export const deleteMsg = async (req: AuthRequest, res: Response) => {
  const selectedContact = req.params.id;
  const msgIds = req.body?.ids;
  if (typeof selectedContact !== "string" || !mongoose.isObjectIdOrHexString(selectedContact) ||
    !Array.isArray(msgIds) || !msgIds.length ||
    msgIds.some((id) => typeof id !== "string" || !mongoose.isObjectIdOrHexString(id))) {
    return res.status(400).json({ message: "Invalid message selection." });
  }
  const userId = new mongoose.Types.ObjectId(req.user!._id);
  const scId = new mongoose.Types.ObjectId(selectedContact);
  const userKey = userId.toString();
  const scKey = scId.toString();
  const objectIds = msgIds.map((id) => new mongoose.Types.ObjectId(id));
  const session = await mongoose.startSession();
  try {
    let forDeletor: {
      _id: string;
      deletedForEveryone: boolean;
      deletedFor: boolean;
      inTrash: boolean;
      content: string;
      attachments: any[];
    }[] = [];
    let forOppostition: Record<string, string[]> = {};

    await session.withTransaction(async () => {
      const msgBulk: AnyBulkWriteOperation[] = [
        {
          updateMany: {
            filter: {
              _id: { $in: objectIds },
              deletedFor: { $in: [userId] },
              $or: [{ sender_id: userId }, { receiver_id: userId }],
            },
            update: {
              $addToSet: { inTrash: userId },
            },
          },
        },
        {
          updateMany: {
            filter: {
              _id: { $in: objectIds },
              $or: [{ seen: "seen", sender_id: userId }, { receiver_id: userId }],
            },
            update: {
              $addToSet: { deletedFor: userId, inTrash: userId },
            },
          },
        },
        {
          updateMany: {
            filter: {
              _id: { $in: objectIds },
              seen: "unseen",
              sender_id: userId,
            },
            update: [
              {
                $set: {
                  deletedForEveryone: true,
                  inTrash: {
                    $setUnion: [
                      { $ifNull: ["$inTrash", []] },
                      [userId, "$receiver_id"],
                    ],
                  },
                  deletedFor: {
                    $setUnion: [
                      { $ifNull: ["$deletedFor", []] },
                      [userId, "$receiver_id"],
                    ],
                  },
                },
              },
            ],
          },
        },
        {
          updateMany: {
            filter: {
              _id: { $in: objectIds },
              seen: "semiseen",
              sender_id: userId,
            },
            update: [
              {
                $set: {
                  deletedFor: {
                    $setUnion: [
                      { $ifNull: ["$deletedFor", []] },
                      [userId, "$receiver_id"],
                    ],
                  },
                },
              },
            ],
          },
        },
      ];

      const participants = {
        $or: [
          { sender_id: userId, receiver_id: scId },
          { sender_id: scId, receiver_id: userId },
        ],
      };
      await Message.bulkWrite(msgBulk.map((operation) => {
        if ("updateMany" in operation) {
          operation.updateMany.filter = { $and: [operation.updateMany.filter, participants, visibleAt()] };
        }
        return operation;
      }), { session });
      const [messagesAgg] = await Message.aggregate([
        {
          $facet: {
            updatedMsg: [
              {
                $match: {
                  _id: { $in: objectIds },
                  $and: [visibleAt()],
                  $or: [
                    { sender_id: userId, receiver_id: scId },
                    { receiver_id: userId, sender_id: scId },
                  ],
                },
              },
              {
                $addFields: {
                  isDeletedForMe: {
                    $in: [userId, { $ifNull: ["$deletedFor", []] }],
                  },
                  inTrash: {
                    $in: [userId, { $ifNull: ["$inTrash", []] }],
                  },
                },
              },
              {
                $project: {
                  sender_id: 1,
                  receiver_id: 1,
                  deletedForEveryone: 1,
                  deletedFor: "$isDeletedForMe",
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
                  inTrash: "$inTrash",
                  seen: 1,
                },
              },
            ],
            lastMsgA: [
              {
                $match: {
                  $or: [
                    { sender_id: userId, receiver_id: scId },
                    { receiver_id: userId, sender_id: scId },
                  ],
                  inTrash: { $ne: userId },
                  $and: [visibleAt()],
                },
              },
              { $sort: { createdAt: -1 } },
              { $limit: 1 },
              {
                $project: {
                  _id: 1,
                  sender_id: 1,
                  receiver_id: 1,
                },
              },
            ],
            lastMsgB: [
              {
                $match: {
                  $or: [
                    { sender_id: userId, receiver_id: scId },
                    { receiver_id: userId, sender_id: scId },
                  ],
                  inTrash: { $ne: scId },
                  $and: [visibleAt()],
                },
              },
              { $sort: { createdAt: -1 } },
              { $limit: 1 },
              {
                $project: {
                  _id: 1,
                  sender_id: 1,
                  receiver_id: 1,
                },
              },
            ],
          },
        },
      ]).session(session);
      const updatedMsg = messagesAgg.updatedMsg as {
        _id: mongoose.Types.ObjectId;
        deletedForEveryone: boolean;
        deletedFor: boolean;
        inTrash: boolean;
        sender_id: string;
        receiver_id: string;
        content: string;
        attachments: any[];
        seen: "seen" | "unseen" | "semiseen";
      }[];
      const ownUnreadIds = updatedMsg.filter((item) => item.deletedFor && String(item.receiver_id) === userKey)
        .map(({ _id }) => _id);
      const peerUnreadIds = updatedMsg.filter((item) => item.deletedFor && item.seen !== "seen" && String(item.sender_id) === userKey)
        .map(({ _id }) => _id);
      const unreadUpdates = {
        ...(ownUnreadIds.length && { [`unreadCounts.${userKey}`]: { $in: ownUnreadIds } }),
        ...(peerUnreadIds.length && { [`unreadCounts.${scKey}`]: { $in: peerUnreadIds } }),
      };
      const lastMsgA = messagesAgg.lastMsgA[0] as {
        _id: mongoose.Types.ObjectId;
        receiver_id: string;
        sender_id: string;
      };
      const lastMsgB = messagesAgg.lastMsgB[0] as {
        _id: mongoose.Types.ObjectId;
        receiver_id: string;
        sender_id: string;
      };

      const sortedParticipants: any[] = [userKey, scKey].sort();
      await Conversation.findOneAndUpdate(
        { participants: sortedParticipants },
        {
          $set: {
            ...(lastMsgA && { [`lastMessage.${userKey}`]: lastMsgA._id }),
            ...(lastMsgB && { [`lastMessage.${scKey}`]: lastMsgB._id }),
          },
          ...(Object.keys(unreadUpdates).length && { $pull: unreadUpdates }),
        },
      ).session(session);

      updatedMsg.forEach((item) => {
        forDeletor.push({
          _id: item._id.toString(),
          deletedForEveryone: item.deletedForEveryone,
          deletedFor: item.deletedFor,
          inTrash: item.inTrash,
          content: item.content,
          attachments: item.attachments,
        });
        if (item.deletedFor && String(item.sender_id) === userKey && item.seen !== "seen") {
          const checkOppo = forOppostition[item.receiver_id];
          if (checkOppo) {
            forOppostition[item.receiver_id] = [
              ...checkOppo,
              item._id.toString(),
            ];
          } else {
            forOppostition[item.receiver_id] = [item._id.toString()];
          }
        }
      });
    });
    if (forDeletor.length) {
      const devices = userSocketIds.get(userKey);
      if (devices?.size) io.to([...devices]).emit("chatChanged", { contactId: scKey });
    }
    const getKeys = Object.keys(forOppostition);
    if (getKeys.length > 0) {
      getKeys.forEach((item) => {
        const online = userSocketIds.get(item);
        if (online) {
          if (online.size) io.to([...online]).emit("chatChanged", { contactId: userKey });
          online.forEach((skt) => {
            io.to(skt).emit("deleteMsgs", {
              ids: forOppostition[item],
              deletedBy: userKey,
            });
          });
        }
      });
    }

    return res.status(200).json(forDeletor);
  } catch (error) {
    getServerError(res, error, "deleteMsg", "Failed to delete message");
  } finally {
    await session.endSession();
  }
};
