import { Types, type InferSchemaType } from "mongoose";
import type CallRecord from "../models/CallRecord";
import User from "../models/User";

export const historyFields =
  "callId callerId receiverId type status initiatedAt answeredAt connectedAt endedAt durationSeconds endReason endedBy";

type HistoryRecord = { _id: Types.ObjectId } & Pick<InferSchemaType<typeof CallRecord.schema>,
  "callId" | "callerId" | "receiverId" | "type" | "status" | "initiatedAt" |
  "answeredAt" | "connectedAt" | "endedAt" | "durationSeconds" | "endReason" | "endedBy">;

export const otherParticipantId = (record: HistoryRecord, userId: string) =>
  record.callerId.toString() === userId ? record.receiverId : record.callerId;

export const getHistoryProfiles = async (ids: Types.ObjectId[]) => {
  const unique = [...new Set(ids.map(String))];
  if (!unique.length) return new Map<string, { _id: string; name: string; pic: string | null }>();
  const users = await User.find({ _id: { $in: unique } }).select("_id name pic").lean();
  return new Map(users.map(({ _id, name, pic }) => [
    _id.toString(), { _id: _id.toString(), name, pic: pic ?? null },
  ]));
};

export const serializeCallHistory = (
  record: HistoryRecord,
  userId: string,
  profiles: Awaited<ReturnType<typeof getHistoryProfiles>>,
) => {
  const otherId = otherParticipantId(record, userId).toString();
  return {
    _id: record._id.toString(),
    callId: record.callId,
    otherParticipant: profiles.get(otherId) ?? { _id: otherId, name: null, pic: null },
    direction: record.callerId.toString() === userId ? "outgoing" : "incoming",
    type: record.type,
    status: record.status,
    initiatedAt: record.initiatedAt,
    answeredAt: record.answeredAt ?? null,
    connectedAt: record.connectedAt ?? null,
    endedAt: record.endedAt ?? null,
    durationSeconds: record.durationSeconds ?? 0,
    endReason: record.endReason ?? null,
    endedBy: record.endedBy?.toString() ?? null,
  };
};
