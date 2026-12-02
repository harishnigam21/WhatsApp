import { Socket } from "socket.io-client";
import { Dispatch, UnknownAction } from "@reduxjs/toolkit";

import { CallState, setCall } from "./slices/CallSlice";

import { webRTCService } from "@/services/webrtc/WebRTCService";
import { callRecoveryService } from "@/services/calling/CallRecoveryService";
import { canRecoverCall } from "@/services/calling/canRecoverCall";

interface WebRTCStore {
  dispatch: Dispatch<UnknownAction>;
  getState: () => unknown;
}

export const registerWebRTCHandlers = (socket: Socket, store: WebRTCStore) => {
  let activeCallId: string | null = null;
  let connectionTimeout: ReturnType<typeof setTimeout> | null = null;
  let reconnectionTimeout: ReturnType<typeof setTimeout> | null = null;
  const CONNECTION_TIMEOUT = 30_000;
  const RECONNECTION_TIMEOUT = 15_000;

  const getCall = () => (store.getState() as { call: CallState }).call;

  const isCurrentCall = (callId: string) => {
    const call = getCall();

    return (
      call.callId === callId &&
      ["connecting", "connected"].includes(call.status)
    );
  };

  const isActiveSession = (callId: string) =>
    activeCallId === callId && isCurrentCall(callId);

  // Release WebRTC resources
  const cleanup = () => {
    activeCallId = null;

    clearAllTimeouts();

    webRTCService.cleanup();

    store.dispatch(
      setCall({
        isReconnecting: false,
      }),
    );
  };

  // Handle WebRTC initialization or negotiation failure
  const handleFailure = (callId: string, error: unknown) => {
    if (!isActiveSession(callId)) return;

    console.error("WebRTC error:", error);

    const signalingWasConnected = getCall().signalingStatus === "connected";

    cleanup();

    callRecoveryService.clearCredentials(callId);

    store.dispatch(
      setCall({
        status: "failed",
        signalingStatus: "disconnected",
        isReconnecting: false,
        isRequestingMedia: false,
        endedAt: new Date().toISOString(),
        error:
          error instanceof Error ? error.message : "WebRTC connection failed",
      }),
    );

    if (socket.connected && signalingWasConnected) {
      socket.emit("call:end", { callId });
    }
  };

  const startConnectionTimeout = (callId: string) => {
    clearConnectionTimeout();

    connectionTimeout = setTimeout(() => {
      connectionTimeout = null;

      if (!isActiveSession(callId)) return;

      const pc = webRTCService.getPeerConnection();

      if (pc?.connectionState === "connected") return;

      handleFailure(callId, new Error("Call connection timed out"));
    }, CONNECTION_TIMEOUT);
  };

  const startReconnectionTimeout = (callId: string) => {
    if (reconnectionTimeout !== null) return;

    reconnectionTimeout = setTimeout(() => {
      reconnectionTimeout = null;

      if (!isActiveSession(callId)) return;

      const pc = webRTCService.getPeerConnection();

      if (pc?.connectionState === "connected") return;

      handleFailure(callId, new Error("Unable to restore call connection"));
    }, RECONNECTION_TIMEOUT);
  };

  // Prepare a new WebRTC session
  const prepareSession = (callId: string) => {
    if (!isCurrentCall(callId)) return false;

    if (activeCallId !== callId) {
      clearAllTimeouts();

      webRTCService.closePeerConnection();

      activeCallId = callId;

      startConnectionTimeout(callId);
    }

    return true;
  };

  // Initialize microphone and peer connection
  const initializeWebRTC = async (callId: string) => {
    if (!isActiveSession(callId)) return null;

    await webRTCService.initializeLocalStream();

    if (!isActiveSession(callId)) return null;

    const pc = webRTCService.createPeerConnection();

    // Send locally generated ICE candidates
    webRTCService.setOnIceCandidate((candidate) => {
      if (!isActiveSession(callId)) return;
      if (!socket.connected) return;

      socket.emit("call:ice-candidate", {
        callId,
        candidate,
      });
    });

    // Monitor actual WebRTC connection state

    pc.onconnectionstatechange = () => {
      if (!isActiveSession(callId)) return;

      const connectionState = pc.connectionState;

      console.log("WebRTC connection state:", connectionState);

      switch (connectionState) {
        case "new":
        case "connecting":
          break;

        case "connected":
          clearAllTimeouts();

          store.dispatch(
            setCall({
              status: "connected",
              isReconnecting: false,
              connectedAt: getCall().connectedAt ?? new Date().toISOString(),
            }),
          );

          break;

        case "disconnected":
          if (getCall().status === "connected") {
            store.dispatch(
              setCall({
                isReconnecting: true,
              }),
            );

            startReconnectionTimeout(callId);
          }

          break;

        case "failed":
          handleFailure(callId, new Error("Peer connection failed"));

          break;

        case "closed":
          handleFailure(
            callId,
            new Error("Peer connection closed unexpectedly"),
          );

          break;
      }
    };

    return pc;
  };

  const clearConnectionTimeout = () => {
    if (connectionTimeout !== null) {
      clearTimeout(connectionTimeout);
      connectionTimeout = null;
    }
  };

  const clearReconnectionTimeout = () => {
    if (reconnectionTimeout !== null) {
      clearTimeout(reconnectionTimeout);
      reconnectionTimeout = null;
    }
  };

  const clearAllTimeouts = () => {
    clearConnectionTimeout();
    clearReconnectionTimeout();
  };
  //Temp
  socket.on("connect", () => {
    const call = getCall();

    console.log("[Socket Reconnected]", {
      socketId: socket.id,
      callId: call.callId,
      callStatus: call.status,
      signalingStatus: call.signalingStatus,
      hasRecoveryCredentials: call.callId
        ? callRecoveryService.hasCredentials(call.callId)
        : false,
      peerConnectionState: webRTCService.getPeerConnection()?.connectionState,
    });
  });
  // CALLER: Receiver accepted the call
  socket.on("call:accepted", async ({ callId }: { callId: string }) => {
    if (getCall().direction !== "outgoing") return;
    if (!prepareSession(callId)) return;

    try {
      const pc = await initializeWebRTC(callId);

      if (!pc || !isActiveSession(callId)) return;

      const offer = await webRTCService.createOffer();

      if (!isActiveSession(callId)) return;

      socket.emit("call:offer", {
        callId,
        offer,
      });

      console.log("SDP offer sent");
    } catch (error) {
      handleFailure(callId, error);
    }
  });

  // RECEIVER: Acceptance confirmed by backend
  socket.on("call:accepted-confirmed", ({ callId }: { callId: string }) => {
    if (getCall().direction !== "incoming") return;

    prepareSession(callId);
  });

  // RECEIVER: Receive caller's SDP offer
  socket.on(
    "call:offer",
    async ({
      callId,
      offer,
    }: {
      callId: string;
      offer: RTCSessionDescriptionInit;
    }) => {
      if (getCall().direction !== "incoming") return;
      if (!prepareSession(callId)) return;

      try {
        const pc = await initializeWebRTC(callId);

        if (!pc || !isActiveSession(callId)) return;

        await webRTCService.setRemoteDescription(offer);

        if (!isActiveSession(callId)) return;

        const answer = await webRTCService.createAnswer();

        if (!isActiveSession(callId)) return;

        socket.emit("call:answer", {
          callId,
          answer,
        });

        console.log("SDP answer sent");
      } catch (error) {
        handleFailure(callId, error);
      }
    },
  );

  // CALLER: Receive receiver's SDP answer
  socket.on(
    "call:answer",
    async ({
      callId,
      answer,
    }: {
      callId: string;
      answer: RTCSessionDescriptionInit;
    }) => {
      if (!isActiveSession(callId)) return;
      if (getCall().direction !== "outgoing") return;

      try {
        await webRTCService.setRemoteDescription(answer);

        console.log("Remote answer applied");
      } catch (error) {
        handleFailure(callId, error);
      }
    },
  );

  // BOTH: Receive remote ICE candidates
  socket.on(
    "call:ice-candidate",
    async ({
      callId,
      candidate,
    }: {
      callId: string;
      candidate: RTCIceCandidateInit;
    }) => {
      if (!isActiveSession(callId)) return;

      try {
        await webRTCService.addIceCandidate(candidate);
      } catch (error) {
        console.error("ICE candidate error:", error);
      }
    },
  );

  // BOTH: Cleanup when the call ends
  socket.on("call:ended", ({ callId }: { callId: string }) => {
    callRecoveryService.clearCredentials(callId);

    if (activeCallId !== callId) return;

    cleanup();
  });

  // Cleanup on socket disconnection

  socket.on("disconnect", (reason) => {
    const call = getCall();

    const isIntentionalDisconnect =
      reason === "io client disconnect" || reason === "io server disconnect";

    if (
      !isIntentionalDisconnect &&
      canRecoverCall(call) &&
      activeCallId === call.callId
    ) {
      console.log("Preserving WebRTC connection:", call.callId);

      return;
    }

    cleanup();

    callRecoveryService.clearCredentials();

    store.dispatch(
      setCall({
        isRequestingMedia: false,
        signalingStatus: "disconnected",
      }),
    );
  });

  const terminalEvents = [
    "call:rejected",
    "call:rejected-elsewhere",
    "call:cancelled",
    "call:cancelled-confirmed",
    "call:timeout",
    "call:missed",
    "call:unavailable",
    "call:answered-elsewhere",
    "call:failed",
    "call:error",
  ];
  terminalEvents.forEach((event) => {
    socket.on(event, () => {
      const call = getCall();

      const isTerminal = [
        "idle",
        "rejected",
        "cancelled",
        "ended",
        "missed",
        "busy",
        "unavailable",
        "failed",
      ].includes(call.status);

      if (!isTerminal) return;
      callRecoveryService.clearCredentials();
      cleanup();

      store.dispatch(
        setCall({
          isRequestingMedia: false,
        }),
      );
    });
  });
};
