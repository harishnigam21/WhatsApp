import type { Response } from "express";
import { Types, type InferSchemaType, type QueryFilter } from "mongoose";
import CallRecord from "../models/CallRecord";
import { getHistoryProfiles, historyFields, otherParticipantId, serializeCallHistory } from "../services/callHistory";
import { notifyCallHistoryDeleted } from "../socket/services/callHistoryNotifications";
import { createCallRateLimiter } from "../socket/services/callRateLimiter";
import type { AuthRequest } from "../types/AuthRequest";
import { terminalCallStatuses } from "../types/call.types";

const objectId = /^[a-f0-9]{24}$/i;
const callIdPattern = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;
const queryKeys = new Set(["limit", "cursor", "direction", "status", "type"]);
const checkRate = createCallRateLimiter();

type HistoryFilter = QueryFilter<InferSchemaType<typeof CallRecord.schema>>;

const participantFilter = (id: Types.ObjectId): HistoryFilter => ({
  $or: [{ callerId: id }, { receiverId: id }],
});

function decodeCursor(value: unknown) {
  if (typeof value !== "string" || value.length > 128 || !/^[A-Za-z0-9_-]+$/.test(value)) return null;
  try {
    const bytes = Buffer.from(value, "base64url");
    if (bytes.toString("base64url") !== value) return null;
    const data: unknown = JSON.parse(bytes.toString("utf8"));
    if (!Array.isArray(data) || data.length !== 2 ||
      typeof data[0] !== "string" || typeof data[1] !== "string" || !objectId.test(data[1])) return null;
    const initiatedAt = new Date(data[0]);
    if (!Number.isFinite(initiatedAt.getTime()) || initiatedAt.toISOString() !== data[0]) return null;
    return { initiatedAt, id: new Types.ObjectId(data[1]) };
  } catch {
    return null;
  }
}

const badRequest = (res: Response, message: string) => res.status(400).json({ success: false, message });
const notFound = (res: Response) => res.status(404).json({ success: false, message: "Call record not found" });
const validCallId = (value: unknown) =>
  typeof value === "string" && callIdPattern.test(value) ? value.toLowerCase() : null;

const withHistoryUser = (
  handle: (req: AuthRequest, res: Response, id: Types.ObjectId) => Promise<unknown>,
) => async (req: AuthRequest, res: Response) => {
  const userId = req.user?._id;
  if (typeof userId !== "string" || !objectId.test(userId)) {
    return res.status(401).json({ success: false, message: "Unauthorized" });
  }
  const id = new Types.ObjectId(userId);
  if (!checkRate(id.toString(), "history")) {
    return res.status(429).json({ success: false, message: "Too many call history requests" });
  }
  try {
    return await handle(req, res, id);
  } catch {
    console.error("Call history request failed", { method: req.method });
    return res.status(500).json({ success: false, message: "Internal Server Error" });
  }
};

export const listCallHistory = withHistoryUser(async (req, res, id) => {
  if (Object.keys(req.query).some((key) => !queryKeys.has(key))) {
    return badRequest(res, "Unknown call history parameter");
  }
  const { limit, direction = "all", status, type, cursor } = req.query;
  const pageSize = limit === undefined ? 20 : typeof limit === "string" && /^[1-9][0-9]?$/.test(limit)
    ? Number(limit) : NaN;
  if (!(pageSize >= 1 && pageSize <= 50)) return badRequest(res, "Invalid limit");
  if (direction !== "all" && direction !== "incoming" && direction !== "outgoing") {
    return badRequest(res, "Invalid direction");
  }
  const terminal = terminalCallStatuses.find((value) => value === status);
  if (status !== undefined && !terminal) return badRequest(res, "Invalid status");
  if (type !== undefined && type !== "audio" && type !== "video") return badRequest(res, "Invalid type");
  const after = cursor === undefined ? null : decodeCursor(cursor);
  if (cursor !== undefined && !after) return badRequest(res, "Invalid cursor");

  const participant = direction === "outgoing" ? { callerId: id }
    : direction === "incoming" ? { receiverId: id } : participantFilter(id);
  const filter: HistoryFilter = {
    ...participant,
    deletedFor: { $ne: id },
    status: terminal ?? { $in: terminalCallStatuses },
    ...(type && { type }),
  };
  if (after) {
    filter.$and = [{ $or: [
      { initiatedAt: { $lt: after.initiatedAt } },
      { initiatedAt: after.initiatedAt, _id: { $lt: after.id } },
    ] }];
  }
  const records = await CallRecord.find(filter).select(historyFields)
    .sort({ initiatedAt: -1, _id: -1 }).limit(pageSize + 1).lean();
  const hasMore = records.length > pageSize;
  const page = records.slice(0, pageSize);
  const userId = id.toString();
  const profiles = await getHistoryProfiles(page.map((record) => otherParticipantId(record, userId)));
  const last = page.at(-1);
  const nextCursor = hasMore && last
    ? Buffer.from(JSON.stringify([last.initiatedAt.toISOString(), last._id.toString()])).toString("base64url")
    : null;
  return res.json({
    success: true,
    data: page.map((record) => serializeCallHistory(record, userId, profiles)),
    hasMore,
    nextCursor,
  });
});

export const getCallHistory = withHistoryUser(async (req, res, id) => {
  const callId = validCallId(req.params.callId);
  if (!callId) return badRequest(res, "Invalid call ID");
  const record = await CallRecord.findOne({
    ...participantFilter(id), callId, status: { $in: terminalCallStatuses }, deletedFor: { $ne: id },
  }).select(historyFields).lean();
  if (!record) return notFound(res);
  const userId = id.toString();
  const profiles = await getHistoryProfiles([otherParticipantId(record, userId)]);
  return res.json({ success: true, data: serializeCallHistory(record, userId, profiles) });
});

export const deleteCallHistory = withHistoryUser(async (req, res, id) => {
  const callId = validCallId(req.params.callId);
  if (!callId) return badRequest(res, "Invalid call ID");
  const scope = { ...participantFilter(id), callId, status: { $in: terminalCallStatuses } };
  const result = await CallRecord.updateOne(
    { ...scope, deletedFor: { $ne: id } },
    { $addToSet: { deletedFor: id } },
  );
  if (!result.acknowledged) throw new Error("Unacknowledged call history deletion");
  if (result.modifiedCount) {
    notifyCallHistoryDeleted(callId, id.toString());
  } else if (!await CallRecord.exists(scope)) {
    return notFound(res);
  }
  return res.json({ success: true, message: "Call record deleted" });
});
