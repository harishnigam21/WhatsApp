import { isAnyOf, type Middleware } from "@reduxjs/toolkit";
import { callAudioService } from "@/services/calling/CallAudioService";
import { isActiveCall } from "./callActions";
import { resetCall, setCall, setCallStatus, type CallState } from "./slices/CallSlice";
import { setLoginStatus, setUser } from "./slices/UserSlice";

type AudioState = { call: CallState; user: { userInfo: { _id: string } | null; loginStatus: string } };
const isCallChange = isAnyOf(setCall, setCallStatus, resetCall);
const identity = (call: CallState) => call.callId ?? call.initiationAttemptId;
const ringingSound = (call: CallState) => {
  if (!identity(call) || call.type !== "audio" || call.status !== "ringing" || call.isRequestingMedia) return;
  if (call.direction === "incoming") return "incoming";
  if (call.direction === "outgoing") return "ringback";
};

function observeCall(previous: CallState, current: CallState) {
  const changedCall = identity(previous) !== identity(current);
  if (changedCall || current.status === "idle") callAudioService.stop();

  const ringing = ringingSound(current);
  if (ringing) {
    if (changedCall || ringingSound(previous) !== ringing) callAudioService.play(ringing);
    return;
  }
  callAudioService.stopLoop();
  if (current.type !== "audio" || !identity(previous) || (changedCall && identity(current))) return;

  if (current.status === "connected" && current.connectedAt && !previous.connectedAt) {
    callAudioService.play("connected");
  } else if (isActiveCall(previous.status) && !isActiveCall(current.status)) {
    if (current.status === "ended" && current.connectedAt) {
      callAudioService.play("ended");
    } else if (current.direction === "outgoing" && (current.status === "busy" || current.status === "rejected")) {
      callAudioService.play("busy");
    } else if ((current.status === "failed" || current.status === "unavailable") &&
      (current.direction === "outgoing" || current.acceptedAt || current.connectedAt)) {
      callAudioService.play("failed");
    }
  }
}

export const callAudioMiddleware: Middleware<{}, AudioState> = (store) => {
  let clearingAccount = false;
  return (next) => (action) => {
    const before = store.getState();
    const accountChanged = setUser.match(action) && action.payload?._id !== before.user.userInfo?._id;
    const leavingSession = setLoginStatus.match(action) && action.payload !== "authenticated";
    if (accountChanged || leavingSession) {
      callAudioService.stop();
      const wasClearing = clearingAccount;
      clearingAccount = true;
      // Account teardown may synchronously dispatch an ended call.
      try {
        return next(action);
      } finally {
        clearingAccount = wasClearing;
      }
    }
    const result = next(action);
    if (isCallChange(action) && !clearingAccount && before.user.loginStatus === "authenticated") {
      observeCall(before.call, store.getState().call);
    }
    return result;
  };
};
