import type { ClientSession } from "mongoose";
import ChatTimer from "../../models/ChatTimer";

export const chatTimerKey = (first: string, second: string) => [first.toLowerCase(), second.toLowerCase()].sort().join(":");
export const visibleAt = (now = new Date()) => ({
  $or: [{ expiresAt: null }, { expiresAt: { $gt: now } }],
});

export async function messageExpiry(first: string, second: string, session?: ClientSession) {
  const query = ChatTimer.findById(chatTimerKey(first, second)).select("seconds").lean();
  if (session) query.session(session);
  const timer = await query;
  return timer?.seconds ? new Date(Date.now() + timer.seconds * 1000) : undefined;
}
