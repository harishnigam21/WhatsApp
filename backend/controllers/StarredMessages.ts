import type { Response } from "express";
import { visibleAt } from "../socket/services/messageExpiry";
import { Types } from "mongoose";
import Contacts from "../models/Contacts";
import Message from "../models/Message";
import User from "../models/User";
import type { AuthRequest } from "../types/AuthRequest";
import { getServerError } from "../utils/serverError";
import { encodeChatCursor, parseChatPage } from "./chatPagination";

type StarredMessage = {
  _id: Types.ObjectId;
  contactId: Types.ObjectId;
  chatName: string;
  fromYou: boolean;
  createdAt: Date;
  content?: string;
  attachmentNames: string[];
};

export async function getStarredMessages(req: AuthRequest, res: Response) {
  const page = parseChatPage(req.query.limit, req.query.cursor);
  if (!page) return res.status(400).json({ message: "Invalid pagination parameters" });
  const { cursor, limit } = page;
  try {
    const owner = new Types.ObjectId(req.user!._id);
    const messages = await Message.aggregate<StarredMessage>([
      {
        $match: {
          starred: owner,
          $or: [{ sender_id: owner }, { receiver_id: owner }],
          deletedFor: { $ne: owner },
          deletedForEveryone: { $ne: true },
          inTrash: { $ne: owner },
          $and: [...(cursor?.id ? [{ $or: [
            { createdAt: { $lt: cursor.date } },
            { createdAt: cursor.date, _id: { $lt: cursor.id } },
          ] }] : []), visibleAt()],
          ...(cursor && !cursor.id && { createdAt: { $lte: cursor.date } }),
        },
      },
      { $sort: { createdAt: -1, _id: -1 } },
      { $limit: limit + 1 },
      {
        $set: {
          fromYou: { $eq: ["$sender_id", owner] },
          contactId: { $cond: [{ $eq: ["$sender_id", owner] }, "$receiver_id", "$sender_id"] },
        },
      },
      {
        $lookup: {
          from: User.collection.name,
          localField: "contactId",
          foreignField: "_id",
          pipeline: [{ $project: { fullPhone: 1 } }],
          as: "peer",
        },
      },
      { $set: { fullPhone: { $arrayElemAt: ["$peer.fullPhone", 0] } } },
      {
        $lookup: {
          from: Contacts.collection.name,
          localField: "fullPhone",
          foreignField: "fullPhone",
          pipeline: [{ $match: { userId: owner } }, { $project: { name: 1 } }, { $limit: 1 }],
          as: "savedContact",
        },
      },
      {
        $project: {
          contactId: 1,
          fromYou: 1,
          createdAt: 1,
          expiresAt: 1,
          content: 1,
          chatName: {
            $cond: [
              { $eq: ["$contactId", owner] },
              "Message yourself",
              { $ifNull: [{ $arrayElemAt: ["$savedContact.name", 0] }, "$fullPhone", "Unknown contact"] },
            ],
          },
          attachmentNames: {
            $map: {
              input: { $ifNull: ["$attachments", []] },
              as: "attachment",
              in: { $ifNull: ["$$attachment.name", "Attachment"] },
            },
          },
        },
      },
    ]);
    const next = messages.length > limit ? encodeChatCursor(messages[limit - 1]) : null;
    return res.json({ messages: messages.slice(0, limit), next });
  } catch (error) {
    return getServerError(res, error, "getStarredMessages");
  }
}
