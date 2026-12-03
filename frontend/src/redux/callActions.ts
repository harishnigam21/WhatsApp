import { createAction } from "@reduxjs/toolkit";
import type { CallState, CallType } from "./slices/CallSlice";
import type { HistoryItem } from "@/services/calling/callHistoryApi";

export const initiateCall = createAction<{
  receiverId: string;
  type: CallType;
}>("call/initiate");

export const acceptCall = createAction("call/accept");
export const rejectCall = createAction("call/reject");
export const cancelCall = createAction("call/cancel");
export const toggleMute = createAction("call/toggleMute");
export const endCall = createAction("call/end");
export const simulateIceRestart = createAction("call/simulateIceRestart");
export const simulateMediaFailure = createAction<"terminal" | "ice-exhausted">("call/simulateMediaFailure");

export const isActiveCall = (status: CallState["status"]) =>
  ["initiating", "ringing", "connecting", "connected"].includes(status);

export const initiateAudioCall = (receiverId: string) => initiateCall({ receiverId, type: "audio" });

export const historyAudioCallback = (item: HistoryItem) =>
  item.type === "audio" && item.otherParticipant.name
    ? initiateAudioCall(item.otherParticipant._id)
    : null;
