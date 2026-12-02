import { randomUUID } from "crypto";
import { CallSession, CallType } from "../../types/call.types";
import { generateRecoveryToken } from "../../utils/callRecoveryToken";
import { clearCallDisconnectTimeouts } from "./callDisconnectManager";

const activeCalls = new Map<string, CallSession>();
const ringingTimeouts = new Map<string, ReturnType<typeof setTimeout>>();

// userId -> callId
const userActiveCalls = new Map<string, string>();

interface CreateCallSessionParams {
  callerId: string;
  receiverId: string;
  callerSocketId: string;
  receiverSocketIds: Set<string>;
  type: CallType;
}

type CreateCallResult =
  | {
      success: true;
      session: CallSession;
      callerRecoveryToken: string;
    }
  | {
      success: false;
      reason: "invalid_receiver" | "receiver_unavailable" | "busy";
    };

export const createCallSession = ({
  callerId,
  receiverId,
  callerSocketId,
  receiverSocketIds,
  type,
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

  const callId = randomUUID();
  const callerRecovery = generateRecoveryToken();

  const session: CallSession = {
    callId,
    callerId,
    receiverId,
    callerSocketId,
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

export const removeCallSession = (callId: string): void => {
  clearCallTimeout(callId);
  clearCallDisconnectTimeouts(callId);

  const session = activeCalls.get(callId);

  if (!session) return;
  delete session.mediaNegotiation;

  if (userActiveCalls.get(session.callerId) === callId) {
    userActiveCalls.delete(session.callerId);
  }

  if (userActiveCalls.get(session.receiverId) === callId) {
    userActiveCalls.delete(session.receiverId);
  }

  activeCalls.delete(callId);
};
