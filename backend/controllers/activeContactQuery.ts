import type { Types } from "mongoose";
import Contacts from "../models/Contacts.js";
import Conversation from "../models/Conversation.js";
import Message, { type IMessage } from "../models/Message.js";
import User from "../models/User.js";
import { visibleAt } from "../socket/services/messageExpiry.js";

interface ChatListRow {
  contact?: {
    _id: Types.ObjectId;
    name?: string;
    fullPhone: string;
    pic: string | null;
    lastSeen?: Date;
  };
  savedContact?: { name?: string };
  lastMessage?: IMessage;
  unread: number;
  updatedAt: Date;
  invitedBy?: Types.ObjectId;
}

export function findChatListRows(userId: Types.ObjectId) {
  return Conversation.aggregate<ChatListRow>([
    { $match: { participants: userId, hiddenFor: { $ne: userId } } },
    { $sort: { updatedAt: -1 } },
    {
      $project: {
        contactIds: { $setDifference: ["$participants", [userId]] },
        lastMessageId: `$lastMessage.${userId}`,
        unreadIds: { $ifNull: [`$unreadCounts.${userId}`, []] },
        updatedAt: 1,
        invitedBy: 1,
      },
    },
    {
      $lookup: {
        from: User.collection.name,
        localField: "contactIds",
        foreignField: "_id",
        pipeline: [{ $project: { name: 1, fullPhone: 1, pic: 1, lastSeen: 1 } }],
        as: "contacts",
      },
    },
    { $set: { contact: { $arrayElemAt: ["$contacts", 0] } } },
    {
      $lookup: {
        from: Contacts.collection.name,
        localField: "contact.fullPhone",
        foreignField: "fullPhone",
        pipeline: [{ $match: { userId } }, { $project: { name: 1 } }],
        as: "savedContacts",
      },
    },
    {
      $lookup: {
        from: Message.collection.name,
        localField: "lastMessageId",
        foreignField: "_id",
        pipeline: [{ $match: visibleAt() }, {
          $project: {
            sender_id: 1, receiver_id: 1, content: 1, seen: 1, attachments: 1,
            inTrash: 1, deletedForEveryone: 1, deletedFor: 1, createdAt: 1, expiresAt: 1,
          },
        }],
        as: "lastMessages",
      },
    },
    {
      $lookup: {
        from: Message.collection.name,
        localField: "unreadIds",
        foreignField: "_id",
        pipeline: [{ $match: visibleAt() }, { $count: "count" }],
        as: "unreadMessages",
      },
    },
    {
      $project: {
        contact: 1,
        savedContact: { $arrayElemAt: ["$savedContacts", 0] },
        lastMessage: { $arrayElemAt: ["$lastMessages", 0] },
        unread: { $ifNull: [{ $arrayElemAt: ["$unreadMessages.count", 0] }, 0] },
        updatedAt: 1,
        invitedBy: 1,
      },
    },
  ]);
}
