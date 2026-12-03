import ChatPreference from "../../models/ChatPreference";

export async function isChatBlocked(sender: string, receiver: string) {
  const first = sender.toLowerCase();
  const second = receiver.toLowerCase();
  if (first === second) return false;
  return !!await ChatPreference.exists({
    _id: { $in: [`${first}:${second}`, `${second}:${first}`] },
    blocked: true,
  });
}
