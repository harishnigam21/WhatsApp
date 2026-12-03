import type { Server } from "socket.io";
import { Types } from "mongoose";
import CallRecord from "../../models/CallRecord";
import { getHistoryProfiles, historyFields, serializeCallHistory } from "../../services/callHistory";
import { terminalCallStatuses } from "../../types/call.types";
import { userSocketIds } from "./userSocketIds";

let emitter: Pick<Server, "to"> | undefined;

export const registerCallHistoryNotifications = (io: Pick<Server, "to">) => {
  emitter = io;
};

export const notifyCallHistoryUpdated = async (callId: string, callerId: string, receiverId: string) => {
  if (!emitter || ![callerId, receiverId].some((id) => userSocketIds.get(id)?.size)) return;
  try {
    const profiles = await getHistoryProfiles([new Types.ObjectId(callerId), new Types.ObjectId(receiverId)]);
    const record = await CallRecord.findOne({ callId, status: { $in: terminalCallStatuses } })
      .select(`${historyFields} deletedFor`).lean();
    if (!record) return;
    const hidden = new Set(record.deletedFor?.map(String));
    for (const id of [callerId, receiverId]) {
      const sockets = userSocketIds.get(id);
      if (!sockets?.size || hidden.has(id)) continue;
      try {
        emitter.to([...sockets]).emit("call:history-updated", serializeCallHistory(record, id, profiles));
      } catch {
        console.error("Call history update notification failed", { callId });
      }
    }
  } catch {
    console.error("Call history update notification failed", { callId });
  }
};

export const notifyCallHistoryDeleted = (callId: string, userId: string) => {
  const sockets = userSocketIds.get(userId);
  if (!emitter || !sockets?.size) return;
  try {
    emitter.to([...sockets]).emit("call:history-deleted", { callId });
  } catch {
    console.error("Call history deletion notification failed", { callId });
  }
};
