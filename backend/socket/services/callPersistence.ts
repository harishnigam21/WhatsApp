import CallRecord from "../../models/CallRecord";
import type { CallEndReason, CallRecordStatus, CallSession } from "../../types/call.types";
import { notifyCallHistoryUpdated } from "./callHistoryNotifications";

const activeStatuses: CallRecordStatus[] = ["ringing", "accepted", "connected"];
const predecessors: Record<CallRecordStatus, CallRecordStatus[]> = {
  ringing: [],
  accepted: ["ringing"],
  connected: ["ringing", "accepted"],
  completed: activeStatuses,
  missed: activeStatuses,
  rejected: activeStatuses,
  cancelled: activeStatuses,
  failed: activeStatuses,
};

let indexesReady: Promise<void> | undefined;

const ensureIndexes = () => {
  indexesReady ??= CallRecord.createIndexes().catch((error: unknown) => {
    // A later transition can retry index creation after a transient failure.
    indexesReady = undefined;
    throw error;
  });
  return indexesReady;
};

export const persistCallRecord = (
  session: CallSession,
  status: CallRecordStatus,
  endReason: CallEndReason | null = null,
  endedBy: string | null = null,
): void => {
  // Snapshot before yielding. A later transition can recreate the full record
  // even if a preceding write has not finished or failed.
  const { callId, callerId, receiverId, type, createdAt, acceptedAt, connectedAt, endedAt } = session;
  const durationSeconds = endedAt && connectedAt
    ? Math.max(0, Math.floor((endedAt.getTime() - connectedAt.getTime()) / 1000))
    : 0;
  const filter = {
    callId,
    status: status === "ringing" ? { $exists: false } : { $in: predecessors[status] },
  };
  const update = {
    $setOnInsert: { callId, callerId, receiverId, type, initiatedAt: createdAt },
    $set: {
      status, answeredAt: acceptedAt ?? null, connectedAt: connectedAt ?? null,
      endedAt: endedAt ?? null, durationSeconds, endedBy, endReason,
    },
  };

  void (async () => {
    try {
      if (CallRecord.db.readyState !== 1) throw new Error("MongoDB unavailable");
      await ensureIndexes();
      let result;
      try {
        result = await CallRecord.updateOne(filter, update, { upsert: true, runValidators: true });
      } catch (error) {
        if (!(error && typeof error === "object" && "code" in error && error.code === 11000 &&
          "keyPattern" in error && (error.keyPattern as { callId?: number } | undefined)?.callId === 1)) throw error;
        // The existing row is either ahead of this event or was inserted by a
        // competing predecessor. Retry the conditional update without upsert.
        if (status !== "ringing") {
          result = await CallRecord.updateOne(filter, update, { runValidators: true });
        }
      }
      if (endedAt && result?.acknowledged && (result.modifiedCount || result.upsertedCount)) {
        void notifyCallHistoryUpdated(callId, callerId, receiverId);
      }
    } catch {
      console.error("Call history write failed", { callId, status });
    }
  })();
};
