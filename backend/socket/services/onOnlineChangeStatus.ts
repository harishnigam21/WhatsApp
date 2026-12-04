import { Server } from "socket.io";
import Message from "../../models/Message";
import NotDelivered from "../../models/NotDelivered";
import { userSocketIds } from "./userSocketIds";
import mongoose from "mongoose";

export const onOnlineChangeStatus = async (userId: string, io: Server) => {
  const session = await mongoose.startSession();
  try {
    const structureMessage = await session.withTransaction(async () => {
      const notDeliveredMessages = await NotDelivered.find({
        receiver_id: userId,
      })
        .session(session)
        .select("_id message_id sender_id")
        .lean();
      if (notDeliveredMessages.length === 0) return {};
      const messageIds = notDeliveredMessages.map((item) => item.message_id);
      await Message.updateMany(
        {
          _id: { $in: messageIds },
          receiver_id: userId,
          seen: "unseen",
        },
        {
          $set: {
            seen: "semiseen",
          },
        },
        { session },
      );
      const messagesBySender = notDeliveredMessages.reduce(
        (acc, item) => {
          const id = item.sender_id.toString();
          const message_id = item.message_id.toString();
          if (acc[id]) {
            acc[id] = [...acc[id], message_id];
          } else {
            acc[id] = [message_id];
          }
          return acc;
        },
        {} as Record<string, string[]>,
      );
      await NotDelivered.deleteMany({ receiver_id: userId }, { session });
      return messagesBySender;
    });
    Object.entries(structureMessage).forEach(([sender_id, messageIds]) => {
      const socketExist = userSocketIds.get(sender_id);
      if (socketExist) {
        for (const socketId of socketExist) {
          io.to(socketId).emit("semiSeenDone", {
            messageIds,
            receiver_id: userId,
          });
        }
      }
    });
  } finally {
    await session.endSession();
  }
};
