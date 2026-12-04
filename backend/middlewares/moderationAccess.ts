import type { NextFunction, Response } from "express";
import type { AuthRequest } from "../types/AuthRequest";

export function canModerate(userId?: string) {
  return Boolean(userId && /^[a-f0-9]{24}$/i.test(userId) &&
    process.env.MODERATOR_USER_IDS?.split(",").some((id) => id.trim().toLowerCase() === userId.toLowerCase()));
}

export function requireModerator(req: AuthRequest, res: Response, next: NextFunction) {
  res.set("Cache-Control", "private, no-store");
  if (!canModerate(req.user?._id && String(req.user._id))) {
    return res.status(403).json({ message: "Moderation access is required." });
  }
  next();
}
