import type { Server, Socket } from "socket.io";
import mongoose from "mongoose";
import NotDelivered from "../../models/NotDelivered";
import Message from "../../models/Message";
import Conversation from "../../models/Conversation";
import { messageSenderProfile } from "../services/messageSenderProfile";
import { userSocketIds } from "../services/userSocketIds";
import { syncSentMessage } from "../services/syncSentMessage";

export function sendMessage(io: Server, socket: Socket, isBlocked?: (sender: string, recipient: string) => Promise<boolean>) {
  const sender = socket.data.userId as string;
  if (!sender) throw new Error("Unauthenticated socket connection");

  socket.on("sendMessage", async (data, acknowledge) => {
    const reply = typeof acknowledge === "function" ? acknowledge : undefined;
    const rawReceiver = data?.receiver_id;
    const content = typeof data?.content === "string" ? data.content.trim() : "";
    const clientMessageId = data?.clientMessageId;
    if (typeof rawReceiver !== "string" || !mongoose.isObjectIdOrHexString(rawReceiver) ||
      !content || content.length > 5000 || (clientMessageId !== undefined &&
        (typeof clientMessageId !== "string" || !/^[a-f0-9-]{36}$/i.test(clientMessageId)))) {
      reply?.({ sendMessage: { success: false, message: "Invalid message" } });
      return;
    }
    const receiver = rawReceiver.toLowerCase();

    try {
      if (clientMessageId) await Message.init();
      const key = { sender_id: sender, clientMessageId };
      const peerDevices = userSocketIds.get(receiver);
      const participants = [sender, receiver].sort().map((id) => new mongoose.Types.ObjectId(id));
      const existing = clientMessageId ? await Message.findOne(key) : null;
      if (!existing && isBlocked && await isBlocked(sender, receiver)) {
        reply?.({ sendMessage: { success: false, message: "Message could not be sent" } });
        return;
      }
      let created = false;
      let message = existing;
      if (!message) {
        try {
          message = await mongoose.connection.transaction(async (session) => {
            const [saved] = await Message.create([{
              sender_id: sender, receiver_id: receiver, content, clientMessageId,
              seen: sender === receiver ? "seen" : peerDevices?.size ? "semiseen" : "unseen",
            }], { session });
            await Conversation.updateOne({ participants }, {
              $set: {
                [`lastMessage.${sender}`]: saved._id,
                [`lastMessage.${receiver}`]: saved._id,
              },
              $setOnInsert: { participants },
              $pull: { hiddenFor: { $in: participants } },
              ...(sender !== receiver && { $addToSet: { [`unreadCounts.${receiver}`]: saved._id } }),
            }, { session, upsert: true, setDefaultsOnInsert: false });
            if (sender !== receiver && !peerDevices?.size) {
              await NotDelivered.create([{ sender_id: sender, receiver_id: receiver, message_id: saved._id }], { session });
            }
            return saved;
          });
          created = true;
        } catch (error) {
          if (!clientMessageId || (error as { code?: number })?.code !== 11000) throw error;
          message = await Message.findOne(key);
          if (!message) throw error;
        }
      }
      if (String(message.receiver_id) !== receiver || message.content !== content) {
        reply?.({ sendMessage: { success: false, message: "Message ID already used" } });
        return;
      }
      const messageData = {
        _id: message._id, sender_id: sender, receiver_id: receiver,
        content: message.content, seen: message.seen, createdAt: message.createdAt,
      };
      reply?.({ sendMessage: { success: true, messageData } });
      if (created) syncSentMessage(io, socket, messageData);
      if (!created || sender === receiver || !peerDevices?.size) return;

      // A first message can arrive before the receiver has any conversation row.
      void messageSenderProfile(sender, receiver).then((senderDetail) => {
        const devices = userSocketIds.get(receiver);
        if (devices?.size) io.to([...devices]).emit("newMessage", { messageData, senderDetail });
      }).catch(() => console.error("Text message notification failed"));
    } catch (error) {
      console.error("Text message could not be delivered", error instanceof Error ? error.name : "Unknown error");
      reply?.({ sendMessage: { success: false, message: "Could not confirm message delivery" } });
    }
  });
}
