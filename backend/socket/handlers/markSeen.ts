import { Server, Socket } from "socket.io";
import { userSocketIds } from "../services/userSocketIds";
import Message from "../../models/Message";
import Conversation from "../../models/Conversation";
import mongoose from "mongoose";
import { visibleAt } from "../services/messageExpiry";

export function markSeen(io: Server, socket: Socket) {
  const authenticatedUserId = socket.data.userId as string | undefined;
  if (!authenticatedUserId) {
    throw new Error("Unauthenticated socket connection");
  }
  socket.on("seen", async (data, acknowledge) => {
    try {
      const { msg_id, sender_id } = data;
      const receiver_id = authenticatedUserId;
      const sortedParticipants = [
        sender_id.toString(),
        receiver_id.toString(),
      ].sort();
      const [message, conversation] = await Promise.all([
        Message.findOneAndUpdate(
          {
            _id: msg_id,
            sender_id,
            receiver_id,
            ...visibleAt(),
          },
          { $set: { seen: "seen" } },
          { returnDocument: "after" },
        ),
        Conversation.findOneAndUpdate(
          {
            participants: sortedParticipants,
          },
          {
            $pull: {
              [`unreadCounts.${receiver_id}`]: new mongoose.Types.ObjectId(
                msg_id,
              ),
            },
          },
          { returnDocument: "after" },
        ),
      ]);
      const senderSocket = userSocketIds.get(sender_id);
      if (!message) throw new Error("No message found");
      const readerDevices = userSocketIds.get(receiver_id);
      if (readerDevices?.size && conversation) {
        const unreadMessageIds = (conversation.unreadCounts?.get(receiver_id) ?? []).map(String);
        io.to([...readerDevices]).emit("chatUnreadUpdated", {
          contactId: sender_id,
          unread: unreadMessageIds.length,
          unreadMessageIds,
          readMessageIds: [String(message._id)],
        });
      }
      acknowledge?.({
        seen: { msg_id, success: true },
      });
      if (senderSocket) {
        for (const socketId of senderSocket) {
          io.to(socketId).emit("seenDone", {
            msg_id: message._id,
            receiver_id: message?.receiver_id,
            lastSeen: message?.updatedAt,
          });
        }
      }
    } catch (error) {
      return acknowledge?.({
        seen: {
          success: false,
          message: "Failed to mark seen",
        },
      });
    }
  });
}
