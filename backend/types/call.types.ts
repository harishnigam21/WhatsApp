export type CallType = "audio" | "video";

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

  // All devices currently receiving the incoming call
  receiverSocketIds: Set<string>;

  // The device that actually accepts the call
  receiverSocketId?: string;

  type: CallType;
  status: CallStatus;

  createdAt: Date;
  acceptedAt?: Date;
  endedAt?: Date;

  callerRecovery: CallParticipantRecovery;
  receiverRecovery?: CallParticipantRecovery;
}
export interface CallParticipantRecovery {
  tokenHash: string;
  disconnectedAt: Date | null;
}
