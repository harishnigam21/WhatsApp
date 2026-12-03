import { randomUUID } from "crypto";
import type { CallEndReason, CallParticipant, CallSession, CallType } from "../../types/call.types";
import { generateRecoveryToken } from "../../utils/callRecoveryToken";
import { clearCallDisconnectTimeouts } from "./callDisconnectManager";
import { persistCallRecord } from "./callPersistence";

const activeCalls = new Map<string, CallSession>();
const ringingTimeouts = new Map<string, ReturnType<typeof setTimeout>>();

// userId -> callId
const userActiveCalls = new Map<string, string>();
const recentAttempts = new Map<string, number>();
const ATTEMPT_WINDOW_MS = 60_000;
const MAX_RECENT_ATTEMPTS = 20_000;

interface CreateCallSessionParams {
  callerId: string;
  receiverId: string;
  callerSocketId: string;
  receiverSocketIds: Set<string>;
  type: CallType;
  attemptId?: string;
}

type CreateCallResult =
  | {
      success: true;
      session: CallSession;
      callerRecoveryToken: string;
    }
  | {
      success: false;
      reason: "invalid_receiver" | "receiver_unavailable" | "busy" | "duplicate_attempt";
    };

export const createCallSession = ({
  callerId,
  receiverId,
  callerSocketId,
  receiverSocketIds,
  type,
  attemptId,
}: CreateCallSessionParams): CreateCallResult => {
  // Prevent calling yourself
  if (callerId === receiverId) {
    return { success: false, reason: "invalid_receiver" };
  }

  // Receiver must have at least one connected socket
  if (receiverSocketIds.size === 0) {
    return { success: false, reason: "receiver_unavailable" };
  }

  // Neither participant can already be in another call
  if (userActiveCalls.has(callerId) || userActiveCalls.has(receiverId)) {
    return { success: false, reason: "busy" };
  }

  if (attemptId) {
    const now = performance.now();
    const key = JSON.stringify([callerId, attemptId]);
    for (const [oldKey, expiresAt] of recentAttempts) {
      if (expiresAt > now) break;
      recentAttempts.delete(oldKey);
    }
    if (recentAttempts.has(key)) return { success: false, reason: "duplicate_attempt" };
    const oldest = recentAttempts.keys().next().value;
    if (recentAttempts.size >= MAX_RECENT_ATTEMPTS && oldest !== undefined) recentAttempts.delete(oldest);
    recentAttempts.set(key, now + ATTEMPT_WINDOW_MS);
  }

  const callId = randomUUID();
  const callerRecovery = generateRecoveryToken();

  const session: CallSession = {
    callId,
    callerId,
    receiverId,
    callerSocketId,
    initiationAttemptId: attemptId,
    receiverSocketIds: new Set(receiverSocketIds),
    type,
    status: "ringing",
    createdAt: new Date(),
    callerRecovery: {
      tokenHash: callerRecovery.tokenHash,
      disconnectedAt: null,
    },
  };

  activeCalls.set(callId, session);

  userActiveCalls.set(callerId, callId);
  userActiveCalls.set(receiverId, callId);
  persistCallRecord(session, "ringing");

  return {
    success: true as const,
    session,
    callerRecoveryToken: callerRecovery.token,
  };
};

export const getCallSession = (callId: string): CallSession | undefined => {
  return activeCalls.get(callId);
};

export const getUserActiveCallId = (userId: string): string | undefined => {
  return userActiveCalls.get(userId);
};

export const clearCallTimeout = (callId: string): void => {
  const timeout = ringingTimeouts.get(callId);
  if (timeout === undefined) return;

  clearTimeout(timeout);
  ringingTimeouts.delete(callId);
};

export const startCallTimeout = (callId: string, onTimeout: () => void): void => {
  clearCallTimeout(callId);
  const timeout = setTimeout(() => {
    if (ringingTimeouts.get(callId) !== timeout) return;

    ringingTimeouts.delete(callId);
    onTimeout();
  }, 30_000);
  ringingTimeouts.set(callId, timeout);
};

export const acceptCallSession = (session: CallSession, socketId: string, tokenHash: string) => {
  clearCallTimeout(session.callId);
  session.status = "accepted";
  session.receiverSocketId = socketId;
  session.acceptedAt = new Date();
  session.receiverRecovery = { tokenHash, disconnectedAt: null };
  persistCallRecord(session, "accepted");
};

export const reportCallMediaConnected = (
  session: CallSession,
  generation: number,
  role: CallParticipant,
  socketId: string,
) => {
  if (session.connectedAt) return;
  if (session.mediaConnectedReports?.generation !== generation) {
    session.mediaConnectedReports = { generation };
  }
  const reports = session.mediaConnectedReports;
  reports[role] = socketId;
  if (reports.caller !== session.callerSocketId || !reports.receiver ||
    reports.receiver !== session.receiverSocketId) return;

  session.connectedAt = new Date();
  delete session.mediaConnectedReports;
  persistCallRecord(session, "connected");
};

export const finalizeCallSession = (
  session: CallSession,
  status: "ended" | "cancelled" | "rejected" | "missed",
  reason: CallEndReason,
  endedBy: string | null = null,
): Date => {
  if (session.endedAt) return session.endedAt;
  const endedAt = new Date();
  session.endedAt = endedAt;
  session.status = status;
  const recordStatus = status !== "ended" ? status
    : reason === "hangup" ? "completed"
    : reason === "caller_cancelled" ? "cancelled" : "failed";
  persistCallRecord(session, recordStatus, reason, endedBy);
  removeCallSession(session.callId);
  return endedAt;
};

export const removeCallSession = (callId: string): void => {
  clearCallTimeout(callId);
  clearCallDisconnectTimeouts(callId);

  const session = activeCalls.get(callId);

  if (!session) return;
  delete session.mediaNegotiation;
  delete session.mediaConnectedReports;

  if (userActiveCalls.get(session.callerId) === callId) {
    userActiveCalls.delete(session.callerId);
  }

  if (userActiveCalls.get(session.receiverId) === callId) {
    userActiveCalls.delete(session.receiverId);
  }

  activeCalls.delete(callId);
};
