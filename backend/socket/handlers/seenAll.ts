import { Server, Socket } from "socket.io";
import { userSocketIds } from "../services/userSocketIds";
import Message from "../../models/Message";
import Conversation from "../../models/Conversation";
import mongoose from "mongoose";
import { visibleAt } from "../services/messageExpiry";

export function seenAll(io: Server, socket: Socket) {
  const authenticatedUserId = socket.data.userId as string | undefined;
  if (!authenticatedUserId) {
    throw new Error("Unauthenticated socket connection");
  }
  socket.on("seenAll", async (data, acknowledge) => {
    const session = await mongoose.startSession();
    try {
      const { sender_id, throughMessageId } = data ?? {};
      const receiver_id = authenticatedUserId;
      if (typeof sender_id !== "string" || !mongoose.isObjectIdOrHexString(sender_id) ||
        (throughMessageId !== undefined &&
          (typeof throughMessageId !== "string" || !mongoose.isObjectIdOrHexString(throughMessageId)))) {
        throw new Error("Invalid conversation or message ID");
      }
      const contactId = sender_id.toLowerCase();
      const participants = [contactId, receiver_id].sort().map((id) => new mongoose.Types.ObjectId(id));
      const unreadPath = `unreadCounts.${receiver_id}`;
      const { unreadMessageIds, readMessageIds } = await session.withTransaction(async () => {
        const conversation = await Conversation.findOne({ participants }).session(session).select(unreadPath);
        const unreadIds = conversation?.unreadCounts?.get(receiver_id) ?? [];
        if (!conversation || !unreadIds.length) return { unreadMessageIds: [], readMessageIds: [] };

        let readIds = unreadIds;
        if (throughMessageId) {
          const boundary = await Message.findOne({
            _id: throughMessageId,
            $or: [
              { sender_id: contactId, receiver_id },
              { sender_id: receiver_id, receiver_id: contactId },
            ],
          }).session(session).select("createdAt");
          if (!boundary) throw new Error("Message not found in this conversation");
          const messages = await Message.find({
            _id: { $in: unreadIds },
            sender_id: contactId,
            receiver_id,
            $and: [visibleAt()],
            $or: [
              { createdAt: { $lt: boundary.createdAt } },
              { createdAt: boundary.createdAt, _id: { $lte: boundary._id } },
            ],
          }).session(session).select("_id").lean();
          readIds = messages.map(({ _id }) => _id);
        }

        if (readIds.length > 0) {
          await Conversation.updateOne(
            { _id: conversation._id },
            { $pull: { [unreadPath]: { $in: readIds } } },
            { session, timestamps: false },
          );
          await Message.updateMany(
            {
              _id: { $in: readIds },
              sender_id: contactId,
              receiver_id,
              seen: { $ne: "seen" },
              ...visibleAt(),
            },
            {
              $set: { seen: "seen" },
            },
            { session },
          );
        }
        const readMessageIds = readIds.map(String);
        const read = new Set(readMessageIds);
        return {
          unreadMessageIds: unreadIds.map(String).filter((id) => !read.has(id)),
          readMessageIds,
        };
      });

      const readerDevices = userSocketIds.get(receiver_id);
      if (readerDevices?.size) {
        io.to([...readerDevices]).emit("chatUnreadUpdated", {
          contactId, unread: unreadMessageIds.length, unreadMessageIds, readMessageIds,
        });
      }
      const senderDevices = userSocketIds.get(contactId);
      acknowledge?.({
        seenAll: { success: true, allSeenOf: contactId },
      });
      if (senderDevices?.size && readMessageIds.length) {
        io.to([...senderDevices]).emit("allSeen", { allSeenBy: receiver_id, messageIds: readMessageIds });
      }
    } catch (error) {
      return acknowledge?.({
        seenAll: {
          success: false,
          message: "Failed to mark seen",
        },
      });
    } finally {
      await session.endSession();
    }
  });
}
