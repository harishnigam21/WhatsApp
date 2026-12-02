import { Socket } from "socket.io-client";
import { Dispatch, UnknownAction } from "@reduxjs/toolkit";
import { CallState, CallType, setCall, resetCall } from "./slices/CallSlice";
import { callRecoveryService } from "@/services/calling/CallRecoveryService";
import { canRecoverCall } from "@/services/calling/canRecoverCall";
import { registerSignalingRecovery } from "@/services/calling/registerSignalingRecovery";
import { registerWebRTCHandlers } from "./registerWebRTCHandlers";

interface CallSocketStore {
  dispatch: Dispatch<UnknownAction>;
  getState: () => unknown;
}

const isActive = (status: CallState["status"]) =>
  ["initiating", "ringing", "connecting", "connected"].includes(status);

export const registerCallSocketHandlers = (
  socket: Socket,
  store: CallSocketStore,
  userId: string,
) => {
  const getCall = () => (store.getState() as { call: CallState }).call;
  const update = (changes: Partial<CallState>) => store.dispatch(setCall(changes));
  const isCurrentCall = (callId: string) => {
    const call = getCall();
    return call.callId === callId && isActive(call.status);
  };

  const cleanup = () => {
    recovery.clear();
    media.cleanup();
    callRecoveryService.clearCredentials();
  };

  const finish = (
    status: CallState["status"],
    changes: Partial<CallState> = {},
  ) => {
    cleanup();
    update({
      status,
      endedAt: new Date().toISOString(),
      signalingStatus: "disconnected",
      remoteSignalingStatus: "unknown",
      remoteRecoveryDeadline: null,
      mediaConnectionState: "idle",
      iceConnectionState: "idle",
      sdpSignalingState: "idle",
      mediaRecoveryStatus: "idle",
      isRequestingMedia: false,
      ...changes,
    });
  };

  const fail = (callId: string, reason: string, notifyServer: boolean) => {
    if (!isCurrentCall(callId)) return;
    if (notifyServer && socket.connected) socket.emit("call:end", { callId });
    console.info("Call signaling recovery failed", { callId, reason });
    finish("failed", { error: reason, recoveryFailure: reason });
  };

  const media = registerWebRTCHandlers(socket, store, (callId, reason) => {
    if (!isCurrentCall(callId)) return;
    console.info("Call media failed", { callId, reason });
    if (socket.connected) {
      socket.emit("call:end", { callId });
    }
    finish("failed", { error: reason, mediaRecoveryStatus: "failed", mediaRecoveryFailure: reason });
  });
  const recovery = registerSignalingRecovery(
    socket, getCall, update, fail, media.onSignalingReady,
  );

  socket.on("call:initiated", (data: {
    callId: string;
    receiverId: string;
    type: CallType;
    status: "ringing";
    recoveryToken: string;
  }) => {
    const call = getCall();
    if (call.status !== "initiating" || call.receiverId !== data.receiverId) return;

    callRecoveryService.setCredentials(data.callId, data.recoveryToken);
    update({
      callId: data.callId,
      callerId: userId,
      receiverId: data.receiverId,
      type: data.type,
      direction: "outgoing",
      status: "ringing",
      signalingStatus: "connected",
    });
  });

  socket.on("call:incoming", (data: {
    callId: string;
    callerId: string;
    type: CallType;
    createdAt: string;
  }) => {
    const call = getCall();
    if (call.callId === data.callId) return;
    // An incoming call can win while outgoing initiation is waiting for the mic.
    if (isActive(call.status) && call.status !== "initiating") return;

    cleanup();
    store.dispatch(resetCall());
    update({
      signalingStatus: "connected",
      callId: data.callId,
      callerId: data.callerId,
      receiverId: userId,
      type: data.type,
      direction: "incoming",
      status: "ringing",
      createdAt: data.createdAt,
    });
  });

  socket.on("call:accepted", (data: { callId: string; acceptedAt: string }) => {
    const call = getCall();
    if (call.callId !== data.callId || call.status !== "ringing" || call.direction !== "outgoing") return;

    update({
      status: "connecting",
      acceptedAt: data.acceptedAt,
      remoteSignalingStatus: "connected",
    });
    media.prepareSession(data.callId);
  });

  socket.on("call:accepted-confirmed", (data: {
    callId: string;
    acceptedAt: string;
    recoveryToken: string;
  }) => {
    const call = getCall();
    if (call.callId !== data.callId || call.status !== "ringing" || call.direction !== "incoming") return;

    callRecoveryService.setCredentials(data.callId, data.recoveryToken);
    update({
      status: "connecting",
      acceptedAt: data.acceptedAt,
      remoteSignalingStatus: "connected",
    });
    media.prepareSession(data.callId);
  });

  for (const event of ["call:answered-elsewhere", "call:rejected-elsewhere"]) {
    socket.on(event, ({ callId }: { callId: string }) => {
      if (!isCurrentCall(callId) || getCall().status !== "ringing") return;
      cleanup();
      store.dispatch(resetCall());
    });
  }

  socket.on("call:rejected", (data: { callId: string; rejectedAt: string }) => {
    if (isCurrentCall(data.callId)) finish("rejected", { endedAt: data.rejectedAt });
  });

  for (const event of ["call:cancelled", "call:cancelled-confirmed"]) {
    socket.on(event, (data: { callId: string; cancelledAt?: string }) => {
      if (isCurrentCall(data.callId)) {
        finish("cancelled", { endedAt: data.cancelledAt ?? new Date().toISOString() });
      }
    });
  }

  for (const event of ["call:timeout", "call:missed"]) {
    socket.on(event, ({ callId }: { callId: string }) => {
      if (isCurrentCall(callId)) finish("missed");
    });
  }

  socket.on("call:unavailable", (data: { callId?: string; receiverId: string }) => {
    const call = getCall();
    if (data.callId ? isCurrentCall(data.callId) :
      call.status === "initiating" && call.receiverId === data.receiverId) {
      finish("unavailable");
    }
  });

  socket.on("call:ended", (data: { callId: string; endedAt: string }) => {
    if (isCurrentCall(data.callId)) finish("ended", { endedAt: data.endedAt });
  });

  socket.on("call:failed", (data: { reason: string }) => {
    if (getCall().status === "initiating") {
      finish(data.reason === "busy" ? "busy" : "failed", { error: data.reason });
    } else if (isActive(getCall().status)) {
      update({ error: data.reason });
    }
  });

  socket.on("call:error", (data: { message: string }) => {
    if (getCall().status === "initiating") finish("failed", { error: data.message });
    else if (isActive(getCall().status)) update({ error: data.message });
  });

  const disposeCall = () => {
    const call = getCall();
    if (!isActive(call.status)) return;
    if (call.callId && socket.connected && call.signalingStatus === "connected" &&
      (call.status === "connecting" || call.status === "connected")) {
      socket.emit("call:end", { callId: call.callId });
    }
    finish("ended");
  };

  socket.on("connect", recovery.recover);
  socket.on("call:participant-disconnected", recovery.onPeerDisconnected);
  socket.on("call:participant-reconnected", recovery.onPeerReconnected);
  socket.on("disconnect", (reason) => {
    const call = getCall();
    if (!isActive(call.status)) return;

    if (reason === "io client disconnect" || reason === "io server disconnect") {
      disposeCall();
      return;
    }
    if (call.callId && canRecoverCall(call)) {
      recovery.preserve(call.callId);
      return;
    }
    finish("ended", { error: "Socket connection lost" });
  });

  return { disposeCall, simulateIceRestart: media.simulateIceRestart };
};
