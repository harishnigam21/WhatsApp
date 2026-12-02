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
  isReconnecting: boolean;
  signalingStatus: CallSignalingStatus;
}

export type CallSignalingStatus = "connected" | "reconnecting" | "disconnected";

const initialState: CallState = {
  callId: null,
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
  isReconnecting: false,
  signalingStatus: "disconnected",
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
