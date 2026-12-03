import type { Server, Socket } from "socket.io";
import { messageSenderProfile } from "./messageSenderProfile";
import { userSocketIds } from "./userSocketIds";

export function syncSentMessage(
  io: Server,
  socket: Socket,
  messageData: { sender_id: string; receiver_id: string },
) {
  const { sender_id, receiver_id } = messageData;
  const otherDevices = () => [...(userSocketIds.get(sender_id) ?? [])]
    .filter((id) => id !== socket.id);
  if (!otherDevices().length) return;

  void messageSenderProfile(receiver_id, sender_id).then((recipient) => {
    const devices = otherDevices();
    if (devices.length) io.to(devices).emit("sentMessageSynced", { messageData, recipient });
  }).catch(() => console.error("Sent message synchronization failed"));
}
