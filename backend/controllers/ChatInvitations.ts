import type { Response } from "express";
import type { AuthRequest } from "../types/AuthRequest";
import { createChatInvitation } from "../utils/chatInvitation";
import { getServerError } from "../utils/serverError";

export function issueChatInvitation(req: AuthRequest, res: Response) {
  const phone: unknown = req.body?.phone;
  if (phone !== undefined && (typeof phone !== "string" || !/^\+[1-9]\d{6,14}$/.test(phone) || phone === req.user!.fullPhone)) {
    return res.status(400).json({ message: "Invalid invitation recipient." });
  }
  try {
    const token = createChatInvitation(String(req.user!._id), phone);
    return res.set("Cache-Control", "no-store").json({ token });
  } catch (error) {
    return getServerError(res, error, "issueChatInvitation");
  }
}
