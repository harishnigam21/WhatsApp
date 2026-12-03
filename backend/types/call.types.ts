export type CallType = "audio" | "video";
export type CallParticipant = "caller" | "receiver";

export const terminalCallStatuses = ["completed", "missed", "rejected", "cancelled", "failed"] as const;
export const callRecordStatuses = ["ringing", "accepted", "connected", ...terminalCallStatuses] as const;
export type CallRecordStatus = (typeof callRecordStatuses)[number];

export const callEndReasons = [
  "hangup", "rejected", "caller_cancelled", "caller_disconnected",
  "ringing_timeout", "receiver_disconnected", "participant_disconnected",
  "media_failed", "ice_recovery_exhausted",
] as const;
export type CallEndReason = (typeof callEndReasons)[number];

export interface CallMediaReference {
  callId: string;
  generation: number;
}

export interface CallMediaCandidate {
  candidate: string;
  sdpMid: string | null;
  sdpMLineIndex: number | null;
  usernameFragment?: string | null;
}

export interface CallMediaNegotiation {
  generation: number;
  offer: { type: "offer"; sdp: string };
  answer?: { type: "answer"; sdp: string };
  candidates: Record<CallParticipant, Map<string, CallMediaCandidate>>;
}

export interface RecoverCallPayload {
  callId: string;
  recoveryToken: string;
}

export type EndCallResponse =
  | { success: true; outcome: "ended" | "already_ended" }
  | { success: false; reason: "stale_generation"; generation: number }
  | { success: false; reason: "invalid_payload" | "unauthorized" | "call_not_accepted" |
      "participant_still_connected" | "recovery_period_expired" | "rate_limited" };

export type CallParticipantAvailability =
  | { status: "connected"; disconnectedAt: null; recoveryDeadline: null; remainingMs: null }
  | { status: "disconnected"; disconnectedAt: string; recoveryDeadline: string; remainingMs: number };

export type RecoverCallResponse =
  | {
      success: true;
      callId: string;
      participant: CallParticipant;
      acceptedAt: string;
      isOtherParticipantDisconnected: boolean;
      otherParticipant: CallParticipantAvailability;
    }
  | {
      success: false;
      reason:
        | "invalid_payload"
        | "call_not_found"
        | "call_not_accepted"
        | "unauthorized"
        | "invalid_recovery_token"
        | "participant_still_connected"
        | "recovery_period_expired"
        | "rate_limited"
        | "internal_error";
    };

interface CallParticipantEvent {
  callId: string;
  userId: string;
  participant: CallParticipant;
}

export interface CallParticipantDisconnectedEvent extends CallParticipantEvent {
  disconnectedAt: string;
  recoveryDeadline: string;
  gracePeriod: number;
  remainingMs: number;
}

export interface CallParticipantReconnectedEvent extends CallParticipantEvent {
  reconnectedAt: string;
}

export type CallStatus =
  | "ringing"
  | "accepted"
  | "rejected"
  | "cancelled"
  | "ended"
  | "missed"
  | "busy";

export interface CallSession {
  callId: string;

  callerId: string;
  receiverId: string;

  callerSocketId: string;
  initiationAttemptId?: string;

  // All devices currently receiving the incoming call
  receiverSocketIds: Set<string>;

  // The device that actually accepts the call
  receiverSocketId?: string;

  type: CallType;
  status: CallStatus;

  createdAt: Date;
  acceptedAt?: Date;
  connectedAt?: Date;
  endedAt?: Date;
  mediaConnectedReports?: {
    generation: number;
    caller?: string;
    receiver?: string;
  };

  callerRecovery: CallParticipantRecovery;
  receiverRecovery?: CallParticipantRecovery;
  mediaNegotiation?: CallMediaNegotiation;
}
export interface CallParticipantRecovery {
  tokenHash: string;
  disconnectedAt: Date | null;
  disconnectExpiresAt?: number;
}
