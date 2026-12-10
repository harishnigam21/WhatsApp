import type { Response } from "express";
import mongoose from "mongoose";
import ChatPreference from "../models/ChatPreference";
import ChatReport from "../models/ChatReport";
import Conversation from "../models/Conversation";
import Message from "../models/Message";
import { io, userSocketIds } from "../server";
import type { AuthRequest } from "../types/AuthRequest";
import { getServerError } from "../utils/serverError";

const fields = "contactId archived pinned markedUnread muted favorite restricted blocked theme list";

function withPreferenceDefaults<T extends { archived?: boolean; pinned?: boolean; markedUnread?: boolean }>(preference: T) {
  return {
    ...preference,
    archived: preference.archived ?? false,
    pinned: preference.pinned ?? false,
    markedUnread: preference.markedUnread ?? false,
  };
}

export async function getChatPreferences(req: AuthRequest, res: Response) {
  try {
    const preferences = await ChatPreference.find({ owner: req.user!._id }).select(fields).lean();
    return res.json(preferences.map(withPreferenceDefaults));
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
  const { archived, pinned, markedUnread, muted, favorite, restricted, blocked, theme, list } = req.body ?? {};
  const changes = {
    ...(typeof archived === "boolean" ? { archived } : {}),
    ...(typeof pinned === "boolean" ? { pinned } : {}),
    ...(typeof markedUnread === "boolean" ? { markedUnread } : {}),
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
    const updatedPreference = withPreferenceDefaults(preference);
    const devices = userSocketIds.get(owner);
    if (devices?.size) io.to([...devices]).emit("chatPreferenceUpdated", updatedPreference);
    return res.json(updatedPreference);
  } catch (error) {
    return getServerError(res, error, "updateChatPreference");
  }
}

export async function markAllChatsUnread(req: AuthRequest, res: Response) {
  const owner = new mongoose.Types.ObjectId(req.user!._id);
  try {
    const updated = await mongoose.connection.transaction(async (session) => {
      const conversations = await Conversation.find({
        participants: owner,
        hiddenFor: { $ne: owner },
      }).select("participants").session(session).lean();
      const contacts = new Set<string>();
      for (const { participants } of conversations) {
        const [contact] = participants.filter((id) => !owner.equals(id));
        contacts.add(String(contact ?? owner));
      }
      if (!contacts.size) return [];

      const existing = await ChatPreference.find({ owner, contactId: { $in: [...contacts] } })
        .select("contactId archived restricted markedUnread").session(session).lean();
      for (const { contactId, archived, restricted, markedUnread } of existing) {
        if (archived || restricted || markedUnread) contacts.delete(String(contactId));
      }
      if (!contacts.size) return [];

      const operations = [...contacts].map((id) => ({
        updateOne: {
          filter: { _id: `${owner}:${id}` },
          update: { $set: { markedUnread: true }, $setOnInsert: { owner, contactId: new mongoose.Types.ObjectId(id) } },
          upsert: true,
        },
      }));
      await ChatPreference.bulkWrite(operations, { session });
      const preferences = await ChatPreference.find({ owner, contactId: { $in: [...contacts] } })
        .select(fields).session(session).lean();
      return preferences.map(withPreferenceDefaults);
    });
    const devices = userSocketIds.get(String(owner));
    if (devices?.size && updated.length) {
      const room = io.to([...devices]);
      for (const preference of updated) room.emit("chatPreferenceUpdated", preference);
    }
    return res.json(updated);
  } catch (error) {
    return getServerError(res, error, "markAllChatsUnread");
  }
}

export function deletePersonalChat(req: AuthRequest, res: Response) {
  return removePersonalHistory(req, res, true);
}

export function clearPersonalChat(req: AuthRequest, res: Response) {
  return removePersonalHistory(req, res, false);
}

async function removePersonalHistory(req: AuthRequest, res: Response, hideChat: boolean) {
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
        ...(hideChat && { $addToSet: { hiddenFor: user } }),
        $unset: { [`lastMessage.${owner}`]: "", [`unreadCounts.${owner}`]: "" },
      }, { session, timestamps: false });
      const reset = hideChat ? { archived: false, pinned: false, markedUnread: false } : { markedUnread: false };
      return ChatPreference.findOneAndUpdate(
        {
          _id: `${owner}:${contactId}`,
          $or: Object.keys(reset).map((key) => ({ [key]: true })),
        },
        { $set: reset },
        { session, returnDocument: "after" },
      ).select(fields).lean();
    });
    const devices = userSocketIds.get(owner);
    if (devices?.size) {
      io.to([...devices]).emit("chatChanged", { contactId });
      if (preference) io.to([...devices]).emit("chatPreferenceUpdated", withPreferenceDefaults(preference));
    }
    return res.json({ success: true, preference: preference ? withPreferenceDefaults(preference) : null });
  } catch (error) {
    return getServerError(res, error, hideChat ? "deletePersonalChat" : "clearPersonalChat");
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
    const changedReason = { $ne: [{ $ifNull: ["$reason", ""] }, { $literal: reason }] };
    await ChatReport.findByIdAndUpdate(`${reporter}:${reported}`, [{
      $set: {
        reporter: new mongoose.Types.ObjectId(reporter),
        reported: new mongoose.Types.ObjectId(reported),
        state: { $cond: [changedReason, "pending", { $ifNull: ["$state", "pending"] }] },
        revision: { $add: [{ $ifNull: ["$revision", 0] }, { $cond: [changedReason, 1, 0] }] },
        reason: { $literal: reason },
        createdAt: { $ifNull: ["$createdAt", "$$NOW"] },
      },
    }], { upsert: true, updatePipeline: true });
    return res.json({ success: true });
  } catch (error) {
    return getServerError(res, error, "reportContact");
  }
}
