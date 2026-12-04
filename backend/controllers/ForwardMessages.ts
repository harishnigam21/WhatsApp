import { createHash } from "node:crypto";
import type { Response } from "express";
import mongoose from "mongoose";
import Conversation from "../models/Conversation";
import Message from "../models/Message";
import NotDelivered from "../models/NotDelivered";
import User from "../models/User";
import { io } from "../server";
import { isChatBlocked } from "../socket/services/chatBlocking";
import { messageSenderProfile } from "../socket/services/messageSenderProfile";
import { onOnlineChangeStatus } from "../socket/services/onOnlineChangeStatus";
import { userSocketIds } from "../socket/services/userSocketIds";
import type { AuthRequest } from "../types/AuthRequest";
import { getServerError } from "../utils/serverError";
import { messageExpiry, visibleAt } from "../socket/services/messageExpiry";

const limit = 20;
const requestIdPattern = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;

function objectIds(value: unknown) {
  if (!Array.isArray(value) || value.length < 1 || value.length > limit) return null;
  const ids: string[] = [];
  for (const id of value) {
    if (typeof id !== "string" || !mongoose.isObjectIdOrHexString(id)) return null;
    ids.push(id.toLowerCase());
  }
  return new Set(ids).size === ids.length ? ids : null;
}

class ForwardError extends Error {}

type MessageDocument = InstanceType<typeof Message>;

function payload(message: MessageDocument) {
  return {
    _id: message._id,
    sender_id: String(message.sender_id),
    receiver_id: String(message.receiver_id),
    content: message.content ?? null,
    attachments: message.attachments,
    seen: message.seen,
    starred: message.starred.some((id) => String(id) === String(message.sender_id)),
    forwarded: true,
    createdAt: message.createdAt,
    expiresAt: message.expiresAt,
  };
}

async function saveForRecipient(sender: string, recipient: string, messageIds: string[], requestId: string) {
  const clientMessageIds = messageIds.map((_, index) => `forward:${requestId}:${recipient}:${index}`);
  const batchHash = createHash("sha256").update(messageIds.join(",")).digest("hex");
  const alreadySent = async (session?: mongoose.ClientSession) => {
    const query = Message.find({
      sender_id: sender,
      receiver_id: recipient,
      clientMessageId: { $in: clientMessageIds },
    }).select("+forwardBatchHash");
    if (session) query.session(session);
    const existing = await query;
    if (!existing.length) return null;
    if (existing.length !== messageIds.length || existing.some((message) => message.forwardBatchHash !== batchHash)) {
      throw new ForwardError("This forwarding request has already been used.");
    }
    // A retry confirms the original write without bringing back messages deleted since that write.
    const visible = existing.filter((message) => (!message.expiresAt || message.expiresAt > new Date()) && !message.deletedForEveryone &&
      !message.deletedFor.some((id) => String(id) === sender) &&
      !message.inTrash.some((id) => String(id) === sender));
    const order = new Map(clientMessageIds.map((id, index) => [id, index]));
    return visible.sort((a, b) => order.get(a.clientMessageId!)! - order.get(b.clientMessageId!)!);
  };

  try {
    return await mongoose.connection.transaction(async (session) => {
      const previous = await alreadySent(session);
      if (previous) return { created: false, messages: previous };
      if (!await User.exists({ _id: recipient }).session(session) || await isChatBlocked(sender, recipient)) {
        throw new ForwardError("Messages could not be forwarded to this chat.");
      }
      const sources = await Message.find({
        _id: { $in: messageIds },
        $or: [{ sender_id: sender }, { receiver_id: sender }],
        deletedFor: { $ne: sender },
        inTrash: { $ne: sender },
        deletedForEveryone: { $ne: true },
        $and: [visibleAt()],
      }).select("content attachments expiresAt").session(session).lean();
      const sourceById = new Map(sources.map((message) => [String(message._id), message]));
      if (sourceById.size !== messageIds.length || sources.some((message) => !message.content?.trim() && !message.attachments?.length)) {
        throw new ForwardError("One or more selected messages are unavailable.");
      }

      const online = Boolean(userSocketIds.get(recipient)?.size);
      const seen = sender === recipient ? "seen" : online ? "semiseen" : "unseen";
      const chatExpiry = await messageExpiry(sender, recipient, session);
      // Build each message in send order so the final ID becomes the last-message pointer.
      const messages = await Message.create(messageIds.map((sourceId, index) => {
        const source = sourceById.get(sourceId)!;
        const expiresAt = source.expiresAt && (!chatExpiry || source.expiresAt < chatExpiry) ? source.expiresAt : chatExpiry;
        return {
          sender_id: sender,
          receiver_id: recipient,
          content: source.content,
          attachments: source.attachments,
          clientMessageId: clientMessageIds[index],
          forwarded: true,
          forwardBatchHash: batchHash,
          seen,
          expiresAt,
        };
      }), { session, ordered: true });
      const ids = messages.map(({ _id }) => _id);
      const lastId = ids[ids.length - 1];
      const participants = [sender, recipient].sort().map((id) => new mongoose.Types.ObjectId(id));
      await Conversation.updateOne({ participants }, {
        $set: {
          [`lastMessage.${sender}`]: lastId,
          [`lastMessage.${recipient}`]: lastId,
        },
        $setOnInsert: { participants },
        $pull: { hiddenFor: { $in: participants } },
        ...(sender !== recipient && { $addToSet: { [`unreadCounts.${recipient}`]: { $each: ids } } }),
      }, { session, upsert: true, setDefaultsOnInsert: false });
      if (seen === "unseen") {
        await NotDelivered.insertMany(ids.map((id) => ({
          sender_id: sender,
          receiver_id: recipient,
          message_id: id,
        })), { session });
      }
      return { created: true, messages };
    });
  } catch (error) {
    if ((error as { code?: number })?.code === 11000) {
      const previous = await alreadySent();
      if (previous) return { created: false, messages: previous };
    }
    throw error;
  }
}

async function notify(sender: string, recipient: string, messages: ReturnType<typeof payload>[]) {
  const [senderDetail, recipientDetail] = await Promise.all([
    sender !== recipient && messageSenderProfile(sender, recipient),
    messageSenderProfile(recipient, sender),
  ]);
  const senderDevices = userSocketIds.get(sender);
  const recipientDevices = sender !== recipient && userSocketIds.get(recipient);
  for (const messageData of messages) {
    if (senderDevices?.size) io.to([...senderDevices]).emit("sentMessageSynced", { messageData, recipient: recipientDetail });
    if (recipientDevices && recipientDevices.size) io.to([...recipientDevices]).emit("newMessage", { messageData, senderDetail });
  }
  // Reconcile a recipient who connected between the save and the notification.
  if (recipientDevices && recipientDevices.size && messages.some(({ seen }) => seen === "unseen")) {
    await onOnlineChangeStatus(recipient, io);
  }
}

export async function forwardMessages(req: AuthRequest, res: Response) {
  const { requestId, messageIds: rawMessages, recipientIds: rawRecipients } = req.body ?? {};
  const messageIds = objectIds(rawMessages);
  const recipientIds = objectIds(rawRecipients);
  if (typeof requestId !== "string" || !requestIdPattern.test(requestId) || !messageIds || !recipientIds) {
    return res.status(400).json({ message: "Invalid forwarding request." });
  }
  const sender = String(req.user!._id);
  try {
    await Message.init();
    const results = [];
    for (const recipientId of recipientIds) {
      try {
        const result = await saveForRecipient(sender, recipientId, messageIds, requestId.toLowerCase());
        const messageData = result.messages.map(payload);
        results.push({ recipientId, success: true, messageData });
        if (result.created) {
          void notify(sender, recipientId, messageData).catch(() => console.error("Forwarded message notification failed"));
        }
      } catch (error) {
        if (!(error instanceof ForwardError)) console.error("Forwarded message could not be saved", error instanceof Error ? error.name : "Unknown error");
        results.push({ recipientId, success: false, error: error instanceof ForwardError ? error.message : "Could not forward messages. Try again." });
      }
    }
    return res.json({ results });
  } catch (error) {
    return getServerError(res, error, "forwardMessages");
  }
}
