import type { Response } from "express";
import mongoose from "mongoose";
import ChatPreference from "../models/ChatPreference";
import ChatReport from "../models/ChatReport";
import Conversation from "../models/Conversation";
import Message from "../models/Message";
import { io, userSocketIds } from "../server";
import type { AuthRequest } from "../types/AuthRequest";
import { getServerError } from "../utils/serverError";

const fields = "contactId archived muted favorite restricted blocked theme list";

function withArchiveDefault<T extends { archived?: boolean }>(preference: T) {
  return { ...preference, archived: preference.archived ?? false };
}

export async function getChatPreferences(req: AuthRequest, res: Response) {
  try {
    const preferences = await ChatPreference.find({ owner: req.user!._id }).select(fields).lean();
    return res.json(preferences.map(withArchiveDefault));
  } catch (error) {
    return getServerError(res, error, "getChatPreferences");
  }
}

export async function updateChatPreference(req: AuthRequest, res: Response) {
  const { id } = req.params;
  const owner = String(req.user!._id);
  if (typeof id !== "string" || !mongoose.isObjectIdOrHexString(id)) {
    return res.status(400).json({ message: "Invalid contact" });
  }
  const { archived, muted, favorite, restricted, blocked, theme, list } = req.body ?? {};
  const changes = {
    ...(typeof archived === "boolean" ? { archived } : {}),
    ...(typeof muted === "boolean" ? { muted } : {}),
    ...(typeof favorite === "boolean" ? { favorite } : {}),
    ...(typeof restricted === "boolean" ? { restricted } : {}),
    ...(typeof blocked === "boolean" ? { blocked } : {}),
    ...(["default", "slate", "plum"].includes(theme) ? { theme } : {}),
    ...(typeof list === "string" && list.trim().length <= 32 ? { list: list.trim() } : {}),
  };
  if (!Object.keys(changes).length) return res.status(400).json({ message: "Invalid preference" });

  try {
    const contactId = id.toLowerCase();
    const preference = await ChatPreference.findByIdAndUpdate(`${owner}:${contactId}`, {
      $set: changes,
      $setOnInsert: { owner, contactId },
    }, { upsert: true, returnDocument: "after" }).select(fields).lean().orFail();
    const updatedPreference = withArchiveDefault(preference);
    const devices = userSocketIds.get(owner);
    if (devices?.size) io.to([...devices]).emit("chatPreferenceUpdated", updatedPreference);
    return res.json(updatedPreference);
  } catch (error) {
    return getServerError(res, error, "updateChatPreference");
  }
}

export async function deletePersonalChat(req: AuthRequest, res: Response) {
  const { id } = req.params;
  const owner = String(req.user!._id);
  if (typeof id !== "string" || !mongoose.isObjectIdOrHexString(id)) {
    return res.status(400).json({ message: "Invalid contact" });
  }
  try {
    const user = new mongoose.Types.ObjectId(owner);
    const contact = new mongoose.Types.ObjectId(id);
    const contactId = contact.toString();
    const participants = [owner, contactId].sort().map((value) => new mongoose.Types.ObjectId(value));
    const preference = await mongoose.connection.transaction(async (session) => {
      await Message.updateMany({
        inTrash: { $ne: user },
        $or: [{ sender_id: user, receiver_id: contact }, { sender_id: contact, receiver_id: user }],
      }, { $addToSet: { inTrash: user } }, { session });
      await Conversation.updateMany({ participants }, {
        $addToSet: { hiddenFor: user },
        $unset: { [`lastMessage.${owner}`]: "", [`unreadCounts.${owner}`]: "" },
      }, { session, timestamps: false });
      return ChatPreference.findOneAndUpdate(
        { _id: `${owner}:${contactId}`, archived: true },
        { $set: { archived: false } },
        { session, returnDocument: "after" },
      ).select(fields).lean();
    });
    const devices = userSocketIds.get(owner);
    if (devices?.size) {
      io.to([...devices]).emit("chatChanged", { contactId });
      if (preference) io.to([...devices]).emit("chatPreferenceUpdated", withArchiveDefault(preference));
    }
    return res.json({ success: true });
  } catch (error) {
    return getServerError(res, error, "deletePersonalChat");
  }
}

export async function reportContact(req: AuthRequest, res: Response) {
  const { id } = req.params;
  const reporter = String(req.user!._id);
  const reason = typeof req.body?.reason === "string" ? req.body.reason.trim() : "";
  if (typeof id !== "string" || !mongoose.isObjectIdOrHexString(id) ||
    id.toLowerCase() === reporter || !reason || reason.length > 500) {
    return res.status(400).json({ message: "Invalid report" });
  }
  try {
    const reported = id.toLowerCase();
    const participants = [reporter, reported].sort().map((value) => new mongoose.Types.ObjectId(value));
    const existingChat = await Conversation.exists({ participants });
    if (!existingChat) return res.status(404).json({ message: "Conversation not found" });
    await ChatReport.findByIdAndUpdate(`${reporter}:${reported}`, {
      $set: { reason }, $setOnInsert: { reporter, reported },
    }, { upsert: true, runValidators: true });
    return res.json({ success: true });
  } catch (error) {
    return getServerError(res, error, "reportContact");
  }
}
