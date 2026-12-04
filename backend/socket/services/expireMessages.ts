import type { Server } from "socket.io";
import mongoose from "mongoose";
import Message from "../../models/Message";
import Conversation from "../../models/Conversation";
import NotDelivered from "../../models/NotDelivered";
import cloudinary from "../../utils/cloudinary";
import { visibleAt } from "./messageExpiry";
import { userSocketIds } from "./userSocketIds";

export async function expireMessages(io: Server) {
  const now = new Date();
  const due = { $or: [{ expiryRetryAt: null }, { expiryRetryAt: { $lte: now } }] };
  const expired = await Message.find({ expiresAt: { $lte: now }, expiryCleanedAt: null, ...due })
    .sort({ expiresAt: 1 }).limit(50).select("sender_id receiver_id attachments expiryHiddenAt").lean();
  for (const message of expired) {
    const sender = String(message.sender_id);
    const receiver = String(message.receiver_id);
    const participants = [message.sender_id, message.receiver_id].sort((a, b) => String(a).localeCompare(String(b)));
    const changed = !message.expiryHiddenAt && await mongoose.connection.transaction(async (session) => {
      const claim = await Message.updateOne({ _id: message._id, expiryHiddenAt: null }, {
        $set: { expiryHiddenAt: now }, $unset: { content: "", starred: "", reactions: "", pinnedBy: "", replyToId: "" },
      }, { session, timestamps: false });
      if (!claim.modifiedCount) return false;
      const conversation = await Conversation.findOne({ participants }).session(session);
      if (conversation) {
        for (const participant of new Set([sender, receiver])) {
          const unread = conversation.unreadCounts?.get(participant);
          if (unread?.some((id) => id.equals(message._id))) {
            conversation.unreadCounts?.set(participant, unread.filter((id) => !id.equals(message._id)));
          }
          if (conversation.lastMessage?.get(participant)?.equals(message._id)) {
            const last = await Message.findOne({
              $or: [{ sender_id: message.sender_id, receiver_id: message.receiver_id }, { sender_id: message.receiver_id, receiver_id: message.sender_id }],
              $and: [visibleAt(now)],
              deletedForEveryone: { $ne: true }, inTrash: { $ne: participant },
            }).session(session).sort({ createdAt: -1, _id: -1 }).select("_id");
            if (last) conversation.lastMessage?.set(participant, last._id);
            else conversation.lastMessage?.delete(participant);
          }
        }
        await conversation.save({ session, timestamps: false });
      }
      await NotDelivered.deleteMany({ message_id: message._id }, { session });
      return true;
    });
    if (changed) {
      for (const participant of new Set([sender, receiver])) {
        const devices = userSocketIds.get(participant);
        if (devices?.size) io.to([...devices]).emit("messageExpired", {
          id: String(message._id), contactId: participant === sender ? receiver : sender,
        });
      }
    }
    try {
      const claim = await Message.updateOne({ _id: message._id, expiryCleanedAt: null, ...due }, {
        $set: { expiryRetryAt: new Date(Date.now() + 2 * 60_000) },
      }, { timestamps: false });
      if (!claim.modifiedCount) continue;
      for (const asset of message.attachments) {
        const { public_id, resource_type } = asset;
        if (!public_id || !resource_type || !["image", "video", "raw"].includes(resource_type)) continue;
        const referenced = await Message.exists({
          attachments: { $elemMatch: { public_id, resource_type } }, ...visibleAt(),
        });
        if (!referenced) {
          const deletion = await cloudinary.uploader.destroy(public_id, { resource_type, invalidate: true });
          if (deletion.result !== "ok" && deletion.result !== "not found") throw new Error("Asset deletion was not confirmed");
        }
      }
      await Message.updateOne({ _id: message._id }, {
        $set: { expiryCleanedAt: new Date() }, $unset: { attachments: "", expiryRetryAt: "" },
      }, { timestamps: false });
    } catch {
      // Retain attachment identifiers for the next cleanup attempt.
    }
  }
}
