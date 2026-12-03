import { Socket } from "socket.io-client";
import { Dispatch, UnknownAction } from "@reduxjs/toolkit";
import { CallState, CallType, setCall, resetCall } from "./slices/CallSlice";
import { callRecoveryService } from "@/services/calling/CallRecoveryService";
import { canRecoverCall } from "@/services/calling/canRecoverCall";
import { registerSignalingRecovery } from "@/services/calling/registerSignalingRecovery";
import { registerPendingCallEnd, type MediaFailureEvent } from "@/services/calling/registerPendingCallEnd";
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
  const pendingEnd = registerPendingCallEnd(socket);
  let initiationTimer: ReturnType<typeof setTimeout> | undefined;
  const getCall = () => (store.getState() as { call: CallState }).call;
  const update = (changes: Partial<CallState>) => store.dispatch(setCall(changes));
  const isCurrentCall = (callId: string) => {
    const call = getCall();
    return call.callId === callId && isActive(call.status);
  };

  const cleanup = () => {
    clearTimeout(initiationTimer);
    initiationTimer = undefined;
    recovery.clear();
    media.cleanup();
    callRecoveryService.clearCredentials();
  };

  const finish = (
    status: CallState["status"],
    changes: Partial<CallState> = {},
  ) => {
    if (!isActive(getCall().status)) return;
    cleanup();
    update({
      status,
      endedAt: new Date().toISOString(),
      initiationAttemptId: null,
      signalingStatus: "disconnected",
      remoteSignalingStatus: "unknown",
      remoteRecoveryDeadline: null,
      mediaConnectionState: "idle",
      iceConnectionState: "idle",
      sdpSignalingState: "idle",
      mediaRecoveryStatus: "idle",
      isRequestingMedia: false,
      isMuted: false,
      ...changes,
    });
  };

  const endLocally = (
    status: "ended" | "failed",
    changes?: Partial<CallState>,
    failure?: { event: MediaFailureEvent; generation: number },
  ) => {
    const call = getCall();
    if (!call.callId || (call.status !== "connected" && call.status !== "connecting")) return;

    const credentials = callRecoveryService.getCredentials();
    const request = {
      callId: call.callId,
      boundSocketId: call.signalingStatus === "connected" ? socket.id : undefined,
      token: credentials?.callId === call.callId ? credentials.token : undefined,
      failure,
    };
    finish(status, changes);
    pendingEnd.queue(request);
  };

  const fail = (callId: string, reason: string, notifyServer: boolean) => {
    if (!isCurrentCall(callId)) return;
    console.info("Call signaling recovery failed", { callId, reason });
    const changes = { error: reason, recoveryFailure: reason };
    if (notifyServer) endLocally("failed", changes);
    else finish("failed", changes);
  };

  const media = registerWebRTCHandlers(socket, store, (callId, reason, failure) => {
    if (!isCurrentCall(callId)) return;
    console.info("Call media failed", { callId });
    endLocally("failed", { error: reason, mediaRecoveryFailure: reason }, failure);
  });
  const recovery = registerSignalingRecovery(
    socket, getCall, update, fail, () => {
      const callId = getCall().callId;
      if (callId) media.prepareSession(callId);
      media.onSignalingReady();
    },
  );

  const isInitiating = (attemptId?: string) => {
    const call = getCall();
    return !!attemptId && call.status === "initiating" && call.initiationAttemptId === attemptId;
  };

  const failInitiation = (attemptId: string, error: string) => {
    if (isInitiating(attemptId)) finish("failed", { error });
  };

  const sendInitiation = (attemptId: string, receiverId: string, type: CallType) => {
    if (!isInitiating(attemptId) || !socket.connected) return;
    pendingEnd.flush();
    const send = () => {
      if (!isInitiating(attemptId) || !socket.connected) return;
      // Let the previous hang-up release the server's busy entry first.
      if (pendingEnd.hasPending()) {
        initiationTimer = setTimeout(send, 100);
        return;
      }
      initiationTimer = setTimeout(() => {
        if (!isInitiating(attemptId)) return;
        failInitiation(attemptId, "Call initiation timed out");
        if (socket.connected) socket.emit("call:cancel", { attemptId });
      }, 8_000);
      socket.emit("call:initiate", { attemptId, receiverId, type });
    };
    send();
  };

  const cancelOutgoing = () => {
    const call = getCall();
    if (call.direction !== "outgoing" ||
      (call.status !== "initiating" && call.status !== "ringing")) return;

    finish("cancelled");
    if (!socket.connected) return;
    if (call.callId) socket.emit("call:cancel", { callId: call.callId });
    else if (call.initiationAttemptId) {
      socket.emit("call:cancel", { attemptId: call.initiationAttemptId });
    }
  };

  const sendAcceptance = (callId: string, token: string, recoveryTokenHash: string) => {
    const socketId = socket.id;
    callRecoveryService.setCredentials(callId, token);
    let attempts = 0;
    const send = () => {
      const call = getCall();
      if (!socket.connected || socket.id !== socketId || call.callId !== callId ||
        call.status !== "ringing" || !callRecoveryService.hasCredentials(callId)) return;
      if (attempts++ >= 4) {
        finish("failed", { error: "Call acceptance timed out" });
        socket.emit("call:end", { callId });
        return;
      }
      initiationTimer = setTimeout(send, 2_000);
      socket.emit("call:accept", { callId, recoveryTokenHash });
    };
    send();
  };

  const rejectIncoming = () => {
    const call = getCall();
    if (call.direction !== "incoming" || call.status !== "ringing" || !call.callId) return;
    const accepting = callRecoveryService.hasCredentials(call.callId);
    finish("rejected");
    if (socket.connected) {
      socket.emit("call:reject", { callId: call.callId });
      // The acceptance may already have committed on this same binding.
      if (accepting) socket.emit("call:end", { callId: call.callId });
    }
  };

  const endCall = () => {
    const call = getCall();
    if (call.direction === "outgoing" && (call.status === "initiating" || call.status === "ringing")) {
      cancelOutgoing();
    } else if (call.status === "ringing" && call.direction === "incoming" && call.callId) {
      rejectIncoming();
    } else {
      endLocally("ended");
    }
  };

  socket.on("call:initiated", (data: {
    callId: string;
    attemptId?: string;
    receiverId: string;
    type: CallType;
    status: "ringing";
    recoveryToken: string;
  }) => {
    const call = getCall();
    if (!isInitiating(data.attemptId) || call.receiverId !== data.receiverId) {
      if (data.attemptId && call.callId !== data.callId && socket.connected) {
        socket.emit("call:cancel", { attemptId: data.attemptId });
      }
      return;
    }

    clearTimeout(initiationTimer);
    initiationTimer = undefined;
    callRecoveryService.setCredentials(data.callId, data.recoveryToken);
    update({
      callId: data.callId,
      initiationAttemptId: null,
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
    if ((store.getState() as { user?: { loginStatus: string } }).user?.loginStatus === "unauthenticated") return;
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
  }) => {
    const call = getCall();
    if (call.callId !== data.callId || call.status !== "ringing" || call.direction !== "incoming" ||
      !callRecoveryService.hasCredentials(data.callId)) return;

    clearTimeout(initiationTimer);
    initiationTimer = undefined;
    update({
      status: "connecting",
      acceptedAt: data.acceptedAt,
      remoteSignalingStatus: "connected",
      isRequestingMedia: false,
    });
    media.prepareSession(data.callId);
  });

  for (const event of ["call:answered-elsewhere", "call:rejected-elsewhere"]) {
    socket.on(event, ({ callId }: { callId: string }) => {
      if (!isCurrentCall(callId) || getCall().status !== "ringing") return;
      finish(event === "call:rejected-elsewhere" ? "rejected" : "ended");
    });
  }

  socket.on("call:rejected", (data: { callId: string }) => {
    if (isCurrentCall(data.callId)) finish("rejected");
  });

  for (const event of ["call:cancelled", "call:cancelled-confirmed"]) {
    socket.on(event, (data: { callId: string }) => {
      if (isCurrentCall(data.callId)) finish("cancelled");
    });
  }

  for (const event of ["call:timeout", "call:missed"]) {
    socket.on(event, ({ callId }: { callId: string }) => {
      if (isCurrentCall(callId)) finish("missed");
    });
  }

  socket.on("call:unavailable", (data: { callId?: string; receiverId: string; attemptId?: string }) => {
    const call = getCall();
    if (data.callId ? isCurrentCall(data.callId) :
      isInitiating(data.attemptId) && call.receiverId === data.receiverId) {
      finish("unavailable");
    }
  });

  socket.on("call:ended", (data: { callId: string }) => {
    pendingEnd.remove(data.callId);
    if (isCurrentCall(data.callId)) finish("ended");
  });

  socket.on("call:failed", (data: { reason: string; attemptId?: string; callId?: string }) => {
    if (isInitiating(data.attemptId)) {
      finish(data.reason === "busy" ? "busy" : "failed", { error: data.reason });
    } else if (data.callId && isCurrentCall(data.callId) && getCall().status === "ringing") {
      finish("failed", { error: data.reason });
    }
  });

  socket.on("call:error", (data: { message: string; attemptId?: string; callId?: string }) => {
    if (isInitiating(data.attemptId) || (data.callId && isCurrentCall(data.callId) &&
      getCall().status === "ringing")) finish("failed", { error: data.message });
  });

  const disposeCall = () => {
    pendingEnd.clear();
    const call = getCall();
    if (!isActive(call.status)) return;
    if (call.direction === "outgoing" &&
      (call.status === "initiating" || call.status === "ringing")) {
      cancelOutgoing();
      return;
    }
    const accepting = call.status === "ringing" && call.direction === "incoming" &&
      call.callId && callRecoveryService.hasCredentials(call.callId);
    finish("ended");
    if (call.callId && socket.connected && call.signalingStatus === "connected" &&
      (accepting || call.status === "connecting" || call.status === "connected")) {
      socket.emit("call:end", { callId: call.callId });
    }
  };

  socket.on("connect", () => {
    pendingEnd.flush();
    recovery.recover();
  });
  socket.on("call:participant-disconnected", recovery.onPeerDisconnected);
  socket.on("call:participant-reconnected", recovery.onPeerReconnected);
  socket.on("disconnect", (reason) => {
    let call = getCall();
    if (reason === "io client disconnect" || reason === "io server disconnect") {
      disposeCall();
      return;
    }
    if (!isActive(call.status)) return;
    // Acceptance may have committed even if this tab missed confirmation.
    if (call.status === "ringing" && call.direction === "incoming" && call.callId &&
      callRecoveryService.hasCredentials(call.callId)) {
      clearTimeout(initiationTimer);
      initiationTimer = undefined;
      update({ status: "connecting", isRequestingMedia: false });
      call = getCall();
    }
    if (call.callId && canRecoverCall(call)) {
      recovery.preserve(call.callId);
      return;
    }
    finish("ended", { error: "Socket connection lost" });
  });

  return {
    disposeCall,
    endCall,
    cancelOutgoing,
    rejectIncoming,
    sendAcceptance,
    sendInitiation,
    failInitiation,
    simulateIceRestart: media.simulateIceRestart,
    simulateMediaFailure: media.simulateMediaFailure,
  };
};
