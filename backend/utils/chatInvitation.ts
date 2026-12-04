import { createHmac } from "node:crypto";
import jwt from "jsonwebtoken";
import mongoose from "mongoose";

const audience = "chat-invitation";
const signingKey = () => createHmac("sha256", process.env.REFRESH_TOKEN_KEY!).update(audience).digest();
const phoneHash = (phone: string) => createHmac("sha256", signingKey()).update(`phone:${phone}`).digest("base64url");

export function createChatInvitation(inviter: string, phone?: string) {
  return jwt.sign(phone ? { target: phoneHash(phone) } : {}, signingKey(), {
    algorithm: "HS256", audience, subject: inviter, expiresIn: "30d",
  });
}

export function invitationInviter(token: unknown, verifiedPhone: string) {
  if (typeof token !== "string" || token.length > 1024) return null;
  try {
    const invitation = jwt.verify(token, signingKey(), { algorithms: ["HS256"], audience });
    if (typeof invitation === "string" || typeof invitation.sub !== "string" ||
      !mongoose.isObjectIdOrHexString(invitation.sub) ||
      (invitation.target !== undefined && invitation.target !== phoneHash(verifiedPhone))) return null;
    return new mongoose.Types.ObjectId(invitation.sub);
  } catch {
    return null;
  }
}
