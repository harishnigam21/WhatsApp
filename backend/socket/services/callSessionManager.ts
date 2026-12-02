import { randomUUID } from "crypto";
import { CallSession, CallType } from "../../types/call.types";
import { generateRecoveryToken } from "../../utils/callRecoveryToken";
import { clearCallDisconnectTimeouts } from "./callDisconnectManager";

const activeCalls = new Map<string, CallSession>();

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

export const removeCallSession = (callId: string): void => {
  clearCallDisconnectTimeouts(callId);

  const session = activeCalls.get(callId);

  if (!session) return;

  if (userActiveCalls.get(session.callerId) === callId) {
    userActiveCalls.delete(session.callerId);
  }

  if (userActiveCalls.get(session.receiverId) === callId) {
    userActiveCalls.delete(session.receiverId);
  }

  activeCalls.delete(callId);
};
