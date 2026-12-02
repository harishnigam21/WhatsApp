import { Socket } from "socket.io-client";
import { Dispatch, UnknownAction } from "@reduxjs/toolkit";
import {
  CallState,
  CallType,
  setCall,
  setCallStatus,
  resetCall,
} from "./slices/CallSlice";
import { callRecoveryService } from "@/services/calling/CallRecoveryService";
import { canRecoverCall } from "@/services/calling/canRecoverCall";

interface CallSocketStore {
  dispatch: Dispatch<UnknownAction>;
  getState: () => unknown;
}

export const registerCallSocketHandlers = (
  socket: Socket,
  store: CallSocketStore,
  userId: string,
) => {
  const getCall = () => (store.getState() as { call: CallState }).call;

  const isCurrentCall = (callId: string) => getCall().callId === callId;

  // Outgoing call successfully initiated
  socket.on(
    "call:initiated",
    (data: {
      callId: string;
      receiverId: string;
      type: CallType;
      status: "ringing";
      recoveryToken: string;
    }) => {
      store.dispatch(resetCall());
      callRecoveryService.setCredentials(data.callId, data.recoveryToken);
      store.dispatch(
        setCall({
          callId: data.callId,
          callerId: userId,
          receiverId: data.receiverId,
          type: data.type,
          direction: "outgoing",
          status: "ringing",
          signalingStatus: "connected",
          createdAt: new Date().toISOString(),
        }),
      );
    },
  );

  // Incoming call
  socket.on(
    "call:incoming",
    (data: {
      callId: string;
      callerId: string;
      type: CallType;
      createdAt: string;
    }) => {
      store.dispatch(resetCall());

      store.dispatch(
        setCall({
          signalingStatus: "connected",
          callId: data.callId,
          callerId: data.callerId,
          receiverId: userId,
          type: data.type,
          direction: "incoming",
          status: "ringing",
          createdAt: data.createdAt,
        }),
      );
    },
  );

  // Caller receives acceptance
  socket.on("call:accepted", (data) => {
    if (!isCurrentCall(data.callId)) return;

    store.dispatch(
      setCall({
        status: "connecting",
        acceptedAt: data.acceptedAt,
      }),
    );
  });

  // Receiver receives acceptance confirmation
  socket.on(
    "call:accepted-confirmed",
    (data: {
      callId: string;
      callerId: string;
      type: CallType;
      acceptedAt: string;
      recoveryToken: string;
    }) => {
      if (!isCurrentCall(data.callId)) return;
      callRecoveryService.setCredentials(data.callId, data.recoveryToken);
      store.dispatch(
        setCall({
          status: "connecting",
          acceptedAt: data.acceptedAt,
        }),
      );
    },
  );

  // Call accepted on another device
  socket.on("call:answered-elsewhere", (data) => {
    if (!isCurrentCall(data.callId)) return;

    store.dispatch(resetCall());
  });

  // Call rejected
  socket.on("call:rejected", (data) => {
    if (!isCurrentCall(data.callId)) return;

    store.dispatch(
      setCall({
        status: "rejected",
        endedAt: data.rejectedAt,
      }),
    );
  });

  // Call rejected on another device
  socket.on("call:rejected-elsewhere", (data) => {
    if (!isCurrentCall(data.callId)) return;

    store.dispatch(resetCall());
  });

  // Call cancelled by caller
  socket.on("call:cancelled", (data) => {
    if (!isCurrentCall(data.callId)) return;

    store.dispatch(setCallStatus("cancelled"));
  });

  // Cancellation confirmation
  socket.on("call:cancelled-confirmed", (data) => {
    if (!isCurrentCall(data.callId)) return;

    store.dispatch(setCallStatus("cancelled"));
  });

  // Outgoing call timed out
  socket.on("call:timeout", (data) => {
    if (!isCurrentCall(data.callId)) return;

    store.dispatch(setCallStatus("missed"));
  });

  // Incoming call missed
  socket.on("call:missed", (data) => {
    if (!isCurrentCall(data.callId)) return;

    store.dispatch(setCallStatus("missed"));
  });

  // Receiver unavailable
  socket.on("call:unavailable", (data) => {
    if (data.callId) {
      if (!isCurrentCall(data.callId)) return;
    } else if (
      getCall().status !== "initiating" ||
      getCall().receiverId !== data.receiverId
    ) {
      return;
    }

    store.dispatch(setCallStatus("unavailable"));
  });

  // Accepted call ended
  socket.on("call:ended", (data) => {
    if (!isCurrentCall(data.callId)) return;

    store.dispatch(
      setCall({
        status: "ended",
        endedAt: data.endedAt,
      }),
    );
  });

  // Call request failed
  socket.on("call:failed", (data) => {
    if (getCall().status === "initiating") {
      store.dispatch(
        setCall({
          status: data.reason === "busy" ? "busy" : "failed",
          error: data.reason,
        }),
      );
    } else {
      store.dispatch(setCall({ error: data.reason }));
    }
  });

  // Unexpected call error
  socket.on("call:error", (data) => {
    store.dispatch(
      setCall({
        error: data.message,
        ...(getCall().status === "initiating"
          ? { status: "failed" as const }
          : {}),
      }),
    );
  });

  // Socket disconnected
  socket.on("disconnect", (reason) => {
    const call = getCall();

    const isActiveCall = [
      "initiating",
      "ringing",
      "connecting",
      "connected",
    ].includes(call.status);

    if (!isActiveCall) return;

    const isIntentionalDisconnect =
      reason === "io client disconnect" || reason === "io server disconnect";

    if (!isIntentionalDisconnect && canRecoverCall(call)) {
      store.dispatch(
        setCall({
          signalingStatus: "reconnecting",
        }),
      );

      console.log("Call signaling disconnected. Preserving call:", call.callId);

      return;
    }

    store.dispatch(
      setCall({
        status: "ended",
        signalingStatus: "disconnected",
        isRequestingMedia: false,
        endedAt: new Date().toISOString(),
        error: "Socket connection lost",
      }),
    );
  });
};
