import { Types } from "mongoose";

export function parseChatPage(rawLimit: unknown, rawCursor: unknown) {
  const limit = rawLimit === undefined ? 20
    : typeof rawLimit === "string" && /^[1-9][0-9]?$/.test(rawLimit) ? Number(rawLimit) : 0;
  if (limit < 1 || limit > 50) return null;
  if (rawCursor === undefined) return { limit, cursor: null };
  if (typeof rawCursor !== "string" || rawCursor.length > 128) return null;

  // Older clients supplied an ISO timestamp rather than an opaque cursor.
  const legacyDate = new Date(rawCursor);
  if (Number.isFinite(+legacyDate) && legacyDate.toISOString() === rawCursor) {
    return { limit, cursor: { date: legacyDate, id: null } };
  }
  if (!/^[A-Za-z0-9_-]+$/.test(rawCursor)) return null;
  try {
    const decoded = Buffer.from(rawCursor, "base64url");
    if (decoded.toString("base64url") !== rawCursor) return null;
    const tuple: unknown = JSON.parse(decoded.toString("utf8"));
    if (!Array.isArray(tuple) || tuple.length !== 2 || typeof tuple[0] !== "string" ||
      typeof tuple[1] !== "string" || !/^[a-f0-9]{24}$/i.test(tuple[1])) return null;
    const date = new Date(tuple[0]);
    if (!Number.isFinite(+date) || date.toISOString() !== tuple[0]) return null;
    return { limit, cursor: { date, id: new Types.ObjectId(tuple[1]) } };
  } catch {
    return null;
  }
}

export const encodeChatCursor = ({ createdAt, _id }: { createdAt: Date; _id: Types.ObjectId }) =>
  Buffer.from(JSON.stringify([createdAt.toISOString(), _id.toString()])).toString("base64url");
