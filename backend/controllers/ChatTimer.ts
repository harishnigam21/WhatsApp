import type { Response } from "express";
import mongoose from "mongoose";
import ChatTimer from "../models/ChatTimer";
import User from "../models/User";
import { io, userSocketIds } from "../server";
import { isChatBlocked } from "../socket/services/chatBlocking";
import { chatTimerKey } from "../socket/services/messageExpiry";
import type { AuthRequest } from "../types/AuthRequest";
import { getServerError } from "../utils/serverError";

export async function updateChatTimer(req: AuthRequest, res: Response) {
  const { id } = req.params;
  const { seconds } = req.body ?? {};
  if (typeof id !== "string" || !mongoose.isObjectIdOrHexString(id) ||
    typeof seconds !== "number" || ![0, 86_400, 604_800, 7_776_000].includes(seconds)) {
    return res.status(400).json({ message: "Invalid disappearing message timer." });
  }
  try {
    const owner = String(req.user!._id);
    const contact = id.toLowerCase();
    if (!(await User.exists({ _id: contact })) || await isChatBlocked(owner, contact)) {
      return res.status(404).json({ message: "Conversation unavailable." });
    }
    const timer = await ChatTimer.findByIdAndUpdate(chatTimerKey(owner, contact), { $set: { seconds } }, {
      upsert: true, returnDocument: "after",
    }).lean().orFail();
    const updatedAt = timer.updatedAt;
    for (const participant of new Set([owner, contact])) {
      const devices = userSocketIds.get(participant);
      if (devices?.size) io.to([...devices]).emit("chatTimerUpdated", {
        contactId: participant === owner ? contact : owner, seconds, updatedAt,
      });
    }
    return res.json({ seconds, updatedAt });
  } catch (error) {
    return getServerError(res, error, "updateChatTimer");
  }
}
