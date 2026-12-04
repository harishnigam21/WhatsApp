import type { Server } from "socket.io";
import Conversation from "../../models/Conversation";
import { userSocketIds } from "./userSocketIds";

export async function notifyChatPresence(
  io: Server, userId: string, online: boolean, lastSeen?: Date,
) {
  try {
    const participants = await Conversation.distinct("participants", { participants: userId });
    if (userSocketIds.has(userId) !== online) return;
    const recipients = [...new Set(participants.flatMap((id) =>
      String(id) === userId ? [] : [...(userSocketIds.get(String(id)) ?? [])]))];
    if (!recipients.length) return;
    if (online) io.to(recipients).emit("joinedUser", { userId });
    else io.to(recipients).emit("getOfflineUser", { userId, lastSeen });
  } catch {
    console.error("Chat presence notification failed");
  }
}
