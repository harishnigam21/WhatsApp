import { Socket } from "socket.io-client";
import { Dispatch, UnknownAction } from "@reduxjs/toolkit";

import { CallState, setCall } from "./slices/CallSlice";

import { webRTCService } from "@/services/webrtc/WebRTCService";

interface WebRTCStore {
  dispatch: Dispatch<UnknownAction>;
  getState: () => unknown;
}

export const registerWebRTCHandlers = (
  socket: Socket,
  store: WebRTCStore,
  onFailure: (callId: string, reason: string) => void,
) => {
  let activeCallId: string | null = null;
  let connectionTimeout: ReturnType<typeof setTimeout> | null = null;
  let reconnectionTimeout: ReturnType<typeof setTimeout> | null = null;
  let deferredFailure: { callId: string; reason: string } | null = null;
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

    deferredFailure = null;
    webRTCService.cleanup();
  };

  const signalingReady = () => {
    const call = getCall();
    return socket.connected &&
      call.signalingStatus === "connected" &&
      call.remoteSignalingStatus === "connected";
  };

  const handleFailure = (callId: string, error: unknown) => {
    if (!isActiveSession(callId)) return;
    const reason = error instanceof Error ? error.message : "WebRTC connection failed";

    const call = getCall();
    if (call.signalingStatus === "reconnecting" || call.remoteSignalingStatus === "disconnected") {
      deferredFailure = { callId, reason };
      return;
    }

    onFailure(callId, reason);
  };

  const onSignalingReady = () => {
    if (!signalingReady() || !deferredFailure) return;
    const failure = deferredFailure;
    deferredFailure = null;
    if (webRTCService.getPeerConnection()?.connectionState !== "connected") {
      handleFailure(failure.callId, new Error(failure.reason));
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
    store.dispatch(setCall({ mediaConnectionState: pc.connectionState }));

    // Send locally generated ICE candidates
    webRTCService.setOnIceCandidate((candidate) => {
      if (!isActiveSession(callId)) return;
      if (!signalingReady()) return;

      socket.emit("call:ice-candidate", {
        callId,
        candidate,
      });
    });

    // Monitor actual WebRTC connection state

    pc.onconnectionstatechange = () => {
      if (!isActiveSession(callId)) return;

      const connectionState = pc.connectionState;

      store.dispatch(setCall({ mediaConnectionState: connectionState }));
      console.log("WebRTC connection state:", connectionState);

      switch (connectionState) {
        case "new":
        case "connecting":
          break;

        case "connected":
          clearAllTimeouts();
          deferredFailure = null;

          store.dispatch(
            setCall({
              status: "connected",
              connectedAt: getCall().connectedAt ?? new Date().toISOString(),
            }),
          );

          break;

        case "disconnected":
          if (getCall().status === "connected") {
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
  const onAccepted = async (callId: string) => {
    if (getCall().direction !== "outgoing") return;
    if (!prepareSession(callId)) return;

    try {
      const pc = await initializeWebRTC(callId);

      if (!pc || !isActiveSession(callId)) return;

      const offer = await webRTCService.createOffer();

      if (!isActiveSession(callId)) return;

      if (!signalingReady()) return;
      socket.emit("call:offer", {
        callId,
        offer,
      });

      console.log("SDP offer sent");
    } catch (error) {
      handleFailure(callId, error);
    }
  };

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

        if (!signalingReady()) return;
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

  return { cleanup, onAccepted, prepareSession, onSignalingReady };
};
