import { createSlice, PayloadAction } from "@reduxjs/toolkit";

export type CallType = "audio" | "video";

export type CallDirection = "incoming" | "outgoing";

export type CallStatus =
  | "idle"
  | "initiating"
  | "ringing"
  | "connecting"
  | "connected"
  | "rejected"
  | "cancelled"
  | "ended"
  | "missed"
  | "busy"
  | "unavailable"
  | "failed";

export interface CallState {
  callId: string | null;
  initiationAttemptId: string | null;
  callerId: string | null;
  receiverId: string | null;

  type: CallType | null;
  direction: CallDirection | null;
  status: CallStatus;

  isMuted: boolean;

  createdAt: string | null;
  acceptedAt: string | null;
  connectedAt: string | null;
  endedAt: string | null;

  error: string | null;
  isRequestingMedia: boolean;
  signalingStatus: CallSignalingStatus;
  remoteSignalingStatus: "unknown" | "connected" | "disconnected";
  remoteRecoveryDeadline: string | null;
  mediaConnectionState: RTCPeerConnectionState | "idle";
  iceConnectionState: RTCIceConnectionState | "idle";
  sdpSignalingState: RTCSignalingState | "idle";
  negotiationGeneration: number;
  mediaRecoveryStatus: "idle" | "passive" | "waiting_for_signaling" | "restarting";
  iceRestartAttempts: number;
  iceConfigurationSource: "turn" | "stun" | "fallback" | null;
  mediaRecoveryFailure: string | null;
  recoveryAttempt: number;
  recoveryFailure: string | null;
}

export type CallSignalingStatus = "connected" | "reconnecting" | "disconnected";

const initialState: CallState = {
  callId: null,
  initiationAttemptId: null,
  callerId: null,
  receiverId: null,

  type: null,
  direction: null,
  status: "idle",

  isMuted: false,

  createdAt: null,
  acceptedAt: null,
  connectedAt: null,
  endedAt: null,

  error: null,
  isRequestingMedia: false,
  signalingStatus: "disconnected",
  remoteSignalingStatus: "unknown",
  remoteRecoveryDeadline: null,
  mediaConnectionState: "idle",
  iceConnectionState: "idle",
  sdpSignalingState: "idle",
  negotiationGeneration: 0,
  mediaRecoveryStatus: "idle",
  iceRestartAttempts: 0,
  iceConfigurationSource: null,
  mediaRecoveryFailure: null,
  recoveryAttempt: 0,
  recoveryFailure: null,
};

const CallSlice = createSlice({
  name: "call",
  initialState,
  reducers: {
    setCall: (state, action: PayloadAction<Partial<CallState>>) => {
      Object.assign(state, action.payload);
    },

    setCallStatus: (state, action: PayloadAction<CallStatus>) => {
      state.status = action.payload;
    },

    setMuted: (state, action: PayloadAction<boolean>) => {
      state.isMuted = action.payload;
    },

    setCallError: (state, action: PayloadAction<string | null>) => {
      state.error = action.payload;
    },

    resetCall: () => ({ ...initialState }),
  },
});

export const { setCall, setCallStatus, setMuted, setCallError, resetCall } =
  CallSlice.actions;

export default CallSlice.reducer;
