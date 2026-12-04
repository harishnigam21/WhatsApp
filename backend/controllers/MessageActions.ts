import type { Response } from "express";
import mongoose from "mongoose";
import Message from "../models/Message";
import MessageReport from "../models/MessageReport";
import { io, userSocketIds } from "../server";
import { isChatBlocked } from "../socket/services/chatBlocking";
import type { AuthRequest } from "../types/AuthRequest";
import { getServerError } from "../utils/serverError";
import { visibleAt } from "../socket/services/messageExpiry";

const emojis = new Set(["👍", "❤️", "😂", "😮", "😢", "🙏"]);

function visibleMessage(id: string, user: mongoose.Types.ObjectId) {
  return {
    _id: id,
    $or: [{ sender_id: user }, { receiver_id: user }],
    deletedForEveryone: { $ne: true },
    deletedFor: { $ne: user },
    inTrash: { $ne: user },
    $and: [visibleAt()],
  };
}

export async function setMessageReaction(req: AuthRequest, res: Response) {
  const { id } = req.params;
  const emoji: unknown = req.body?.emoji;
  if (typeof id !== "string" || !mongoose.isObjectIdOrHexString(id) ||
    (emoji !== null && (typeof emoji !== "string" || !emojis.has(emoji)))) {
    return res.status(400).json({ message: "Invalid message or reaction" });
  }
  try {
    const user = new mongoose.Types.ObjectId(req.user!._id);
    const filter = visibleMessage(id, user);
    if (emoji) {
      const participants = await Message.findOne(filter).select("sender_id receiver_id").lean();
      if (!participants) return res.status(404).json({ message: "Message not found" });
      if (await isChatBlocked(String(participants.sender_id), String(participants.receiver_id))) {
        return res.status(403).json({ message: "Reaction could not be sent" });
      }
    }

    const otherReactions = {
      $filter: {
        input: { $ifNull: ["$reactions", []] },
        as: "reaction",
        cond: { $ne: ["$$reaction.userId", user] },
      },
    };
    const message = await Message.findOneAndUpdate(filter, [{
      $set: {
        reactions: emoji ? { $concatArrays: [otherReactions, [{ userId: user, emoji }]] } : otherReactions,
        reactionRevision: { $add: [{ $ifNull: ["$reactionRevision", 0] }, 1] },
      },
    }], { updatePipeline: true, returnDocument: "after", timestamps: false })
      .select("sender_id receiver_id deletedFor inTrash reactions reactionRevision").lean();
    if (!message) return res.status(404).json({ message: "Message not found" });

    const data = {
      id: String(message._id),
      reactions: message.reactions.map(({ userId, emoji }) => ({ userId: String(userId), emoji })),
      reactionRevision: message.reactionRevision,
    };
    const hiddenFrom = new Set([...(message.deletedFor ?? []), ...(message.inTrash ?? [])].map(String));
    const devices = new Set<string>();
    for (const participant of [message.sender_id, message.receiver_id].map(String)) {
      if (hiddenFrom.has(participant)) continue;
      for (const device of userSocketIds.get(participant) ?? []) devices.add(device);
    }
    if (devices.size) io.to([...devices]).emit("messageReactionsUpdated", data);
    return res.json(data);
  } catch (error) {
    return getServerError(res, error, "setMessageReaction");
  }
}

export async function setMessagePin(req: AuthRequest, res: Response) {
  const { id } = req.params;
  const pinned: unknown = req.body?.pinned;
  if (typeof id !== "string" || !mongoose.isObjectIdOrHexString(id) || typeof pinned !== "boolean") {
    return res.status(400).json({ message: "Invalid message or pin state" });
  }
  try {
    const user = new mongoose.Types.ObjectId(req.user!._id);
    const message = await Message.findOneAndUpdate(visibleMessage(id, user),
      pinned ? { $addToSet: { pinnedBy: user } } : { $pull: { pinnedBy: user } },
      { returnDocument: "after", timestamps: false }).select("_id").lean();
    if (!message) return res.status(404).json({ message: "Message not found" });

    const data = { id: String(message._id), pinned };
    const devices = userSocketIds.get(String(user));
    if (devices?.size) io.to([...devices]).emit("messagePinUpdated", data);
    return res.json(data);
  } catch (error) {
    return getServerError(res, error, "setMessagePin");
  }
}

export async function reportMessage(req: AuthRequest, res: Response) {
  const { id } = req.params;
  const reason = typeof req.body?.reason === "string" ? req.body.reason.trim() : "";
  if (typeof id !== "string" || !mongoose.isObjectIdOrHexString(id) || !reason || reason.length > 500) {
    return res.status(400).json({ message: "Invalid report" });
  }
  try {
    const reporter = new mongoose.Types.ObjectId(req.user!._id);
    const source = await Message.findOne({
      ...visibleMessage(id, reporter),
      sender_id: { $ne: reporter },
      receiver_id: reporter,
    }).select("sender_id").lean();
    if (!source) return res.status(404).json({ message: "Message not found" });
    await MessageReport.findByIdAndUpdate(`${reporter}:${source._id}`, {
      $set: { reason },
      $setOnInsert: { messageId: source._id, reporter, reported: source.sender_id },
    }, { upsert: true, runValidators: true });
    return res.json({ success: true });
  } catch (error) {
    return getServerError(res, error, "reportMessage");
  }
}
