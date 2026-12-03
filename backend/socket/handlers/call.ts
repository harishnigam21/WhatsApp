import { registerCallMediaHandlers } from "./callMedia";
import { checkCallRate, type CheckCallRate } from "../services/callRateLimiter";
import { Server, Socket } from "socket.io";
import { userSocketIds } from "../services/userSocketIds";
import {
  acceptCallSession,
  createCallSession,
  finalizeCallSession,
  getCallSession,
  getUserActiveCallId,
  startCallTimeout,
} from "../services/callSessionManager";
import type {
  CallParticipant,
  CallEndReason,
  CallParticipantAvailability,
  CallParticipantDisconnectedEvent,
  CallParticipantReconnectedEvent,
  CallParticipantRecovery,
  CallSession,
  EndCallResponse,
  RecoverCallPayload,
  RecoverCallResponse,
} from "../../types/call.types";
import { verifyRecoveryToken } from "../../utils/callRecoveryToken";
import {
  clearParticipantDisconnectTimeout,
  getDisconnectGracePeriod,
  startParticipantDisconnectTimeout,
} from "../services/callDisconnectManager";

interface InitiateCallPayload {
  attemptId?: string;
  receiverId: string;
  type: "audio" | "video";
}
interface AcceptCallPayload {
  callId: string;
  recoveryTokenHash: string;
}
const getRecoveryDeadline = (disconnectedAt: Date): number =>
  disconnectedAt.getTime() + getDisconnectGracePeriod();

const remainingRecoveryMs = (recovery: CallParticipantRecovery): number =>
  Math.max(0, Math.ceil((recovery.disconnectExpiresAt ?? 0) - performance.now()));

const getParticipantAvailability = (
  recovery: CallParticipantRecovery | undefined,
): CallParticipantAvailability => {
  if (!recovery?.disconnectedAt) {
    return { status: "connected", disconnectedAt: null, recoveryDeadline: null, remainingMs: null };
  }

  return {
    status: "disconnected",
    disconnectedAt: recovery.disconnectedAt.toISOString(),
    recoveryDeadline: new Date(getRecoveryDeadline(recovery.disconnectedAt)).toISOString(),
    remainingMs: remainingRecoveryMs(recovery),
  };
};

const endAcceptedCall = (
  io: Server,
  session: CallSession,
  endedBy: string,
  reason: "hangup" | "participant_disconnected" | "caller_cancelled" |
    Extract<CallEndReason, "media_failed" | "ice_recovery_exhausted">,
  requestingSocketId?: string,
) => {
  const endedAt = finalizeCallSession(session, "ended", reason, endedBy);

  const acceptedDurationSeconds = session.acceptedAt
    ? Math.max(0, Math.floor((endedAt.getTime() - session.acceptedAt.getTime()) / 1000))
    : 0;
  const payload = {
    callId: session.callId,
    endedBy,
    endedAt: endedAt.toISOString(),
    acceptedDurationSeconds,
    durationSeconds: acceptedDurationSeconds,
    reason: reason === "participant_disconnected" ? reason : "hangup",
  };
  const recipients = new Set([session.callerSocketId]);
  if (session.receiverSocketId) recipients.add(session.receiverSocketId);
  if (requestingSocketId) recipients.add(requestingSocketId);
  io.to([...recipients]).emit("call:ended", payload);
};

const cancelRingingCall = (io: Server, session: CallSession, reason?: "caller_disconnected") => {
  const endedAt = finalizeCallSession(session, "cancelled", reason ?? "caller_cancelled", session.callerId);
  const payload = {
    callId: session.callId,
    callerId: session.callerId,
    cancelledAt: endedAt.toISOString(),
    reason,
  };
  io.to([...session.receiverSocketIds]).emit("call:cancelled", payload);
  io.to(session.callerSocketId).emit("call:cancelled-confirmed", payload);
};

export const registerCallHandlers = (io: Server, socket: Socket, limit: CheckCallRate = checkCallRate,
  isBlocked?: (sender: string, recipient: string) => Promise<boolean>) => {
  socket.on("call:initiate", async (payload: InitiateCallPayload) => {
    const attemptId = typeof payload?.attemptId === "string" && payload.attemptId.length <= 64
      ? payload.attemptId : undefined;
    try {
      const callerId = socket.data.userId as string;
      if (!limit(callerId, "initiate")) {
        socket.emit("call:failed", { attemptId, reason: "rate_limited" });
        return;
      }

      if (
        !payload ||
        typeof payload.receiverId !== "string" ||
        !["audio", "video"].includes(payload.type)
      ) {
        socket.emit("call:error", {
          attemptId,
          message: "Invalid call request",
        });
        return;
      }

      const { receiverId, type } = payload;

      // Get all connected sockets of the receiver
      const receiverSockets = userSocketIds.get(receiverId);

      if (!receiverSockets || receiverSockets.size === 0) {
        socket.emit("call:unavailable", { receiverId, attemptId });
        return;
      }
      if (isBlocked && await isBlocked(callerId, receiverId)) {
        socket.emit("call:unavailable", { receiverId, attemptId });
        return;
      }
      if (socket.connected === false || !receiverSockets.size) return;

      const result = createCallSession({
        callerId,
        receiverId,
        callerSocketId: socket.id,
        receiverSocketIds: receiverSockets,
        type,
        attemptId,
      });

      if (!result.success) {
        socket.emit("call:failed", {
          attemptId,
          reason: result.reason,
        });
        return;
      }

      const { session } = result;
      startCallTimeout(session.callId, () => {
        const currentSession = getCallSession(session.callId);

        // Ignore if the call was already handled
        if (!currentSession || currentSession.status !== "ringing") {
          return;
        }

        const endedAt = finalizeCallSession(currentSession, "missed", "ringing_timeout");

        // Notify caller
        io.to(currentSession.callerSocketId).emit("call:timeout", {
          callId: currentSession.callId,
          receiverId: currentSession.receiverId,
          endedAt,
        });

        // Notify all receiver devices
        for (const receiverSocketId of currentSession.receiverSocketIds) {
          io.to(receiverSocketId).emit("call:missed", {
            callId: currentSession.callId,
            callerId: currentSession.callerId,
            endedAt,
          });
        }
      });

      // Notify the caller that the call request was created
      socket.emit("call:initiated", {
        callId: session.callId,
        receiverId,
        type,
        status: session.status,
        attemptId,
        recoveryToken: result.callerRecoveryToken,
      });

      // Notify all receiver devices
      io.to(Array.from(receiverSockets)).emit("call:incoming", {
        callId: session.callId,
        callerId,
        type,
        createdAt: session.createdAt,
      });
    } catch (error) {
      console.error("Call initiation error:", error);

      socket.emit("call:error", {
        attemptId,
        message: "Unable to initiate call",
      });
    }
  });

  socket.on("call:accept", (payload: AcceptCallPayload) => {
    try {
      const receiverId = socket.data.userId as string;
      if (!limit(receiverId, "accept")) {
        socket.emit("call:failed", { callId: payload?.callId, reason: "rate_limited" });
        return;
      }

      if (!payload || typeof payload.callId !== "string" ||
        typeof payload.recoveryTokenHash !== "string" || !/^[a-f0-9]{64}$/.test(payload.recoveryTokenHash)) {
        socket.emit("call:error", {
          callId: payload?.callId,
          message: "Invalid call acceptance request",
        });
        return;
      }

      const session = getCallSession(payload.callId);

      if (!session) {
        socket.emit("call:failed", {
          callId: payload.callId,
          reason: "call_not_found",
        });
        return;
      }

      // Only the intended receiver can accept
      if (session.receiverId !== receiverId) {
        socket.emit("call:failed", {
          callId: payload.callId,
          reason: "unauthorized",
        });
        return;
      }

      // Only a device that received this call can accept it
      if (!session.receiverSocketIds.has(socket.id)) {
        socket.emit("call:failed", {
          callId: payload.callId,
          reason: "invalid_device",
        });
        return;
      }

      // Prevent multiple devices from accepting the same call
      const confirm = () => socket.emit("call:accepted-confirmed", {
        callId: session.callId,
        callerId: session.callerId,
        type: session.type,
        acceptedAt: session.acceptedAt,
      });
      if (session.status !== "ringing") {
        if (session.status === "accepted" && session.receiverSocketId === socket.id &&
          session.receiverRecovery?.disconnectedAt === null &&
          session.receiverRecovery.tokenHash === payload.recoveryTokenHash) {
          confirm();
          return;
        }
        socket.emit("call:failed", {
          callId: payload.callId,
          reason: "call_already_handled",
        });
        return;
      }
      acceptCallSession(session, socket.id, payload.recoveryTokenHash);
      // Notify caller
      io.to(session.callerSocketId).emit("call:accepted", {
        callId: session.callId,
        receiverId,
        receiverSocketId: socket.id,
        acceptedAt: session.acceptedAt,
      });

      // Confirm acceptance to the accepting device
      confirm();

      // Notify other receiver devices
      for (const receiverSocketId of session.receiverSocketIds) {
        if (receiverSocketId !== socket.id) {
          io.to(receiverSocketId).emit("call:answered-elsewhere", {
            callId: session.callId,
          });
        }
      }
    } catch (error) {
      console.error("Call acceptance error:", error);

      socket.emit("call:error", {
        callId: payload?.callId,
        message: "Unable to accept call",
      });
    }
  });

  // Reject an incoming call
  socket.on("call:reject", (payload: { callId: string }) => {
    try {
      const receiverId = socket.data.userId as string;

      if (!payload || typeof payload.callId !== "string") {
        socket.emit("call:error", {
          callId: payload?.callId,
          message: "Invalid rejection request",
        });
        return;
      }

      const session = getCallSession(payload.callId);

      if (!session) {
        socket.emit("call:failed", { callId: payload.callId, reason: "call_not_found" });
        return;
      }

      // Only the intended receiver can reject
      if (
        session.receiverId !== receiverId ||
        !session.receiverSocketIds.has(socket.id)
      ) {
        socket.emit("call:failed", { callId: payload.callId, reason: "unauthorized" });
        return;
      }

      // Reject only while the call is ringing
      if (session.status !== "ringing") {
        socket.emit("call:failed", {
          callId: payload.callId,
          reason: "call_already_handled",
        });
        return;
      }
      const rejectedAt = finalizeCallSession(session, "rejected", "rejected", receiverId);

      // Notify caller
      io.to(session.callerSocketId).emit("call:rejected", {
        callId: session.callId,
        receiverId,
        rejectedAt,
      });

      // Notify the receiver's other devices
      for (const receiverSocketId of session.receiverSocketIds) {
        if (receiverSocketId !== socket.id) {
          io.to(receiverSocketId).emit("call:rejected-elsewhere", {
            callId: session.callId,
          });
        }
      }

      socket.emit("call:rejected", {
        callId: session.callId,
        rejectedAt,
      });
    } catch (error) {
      console.error("Call rejection error:", error);

      socket.emit("call:error", {
        callId: payload?.callId,
        message: "Unable to reject call",
      });
    }
  });

  socket.on("call:cancel", (payload: { callId?: string; attemptId?: string }) => {
    const callerId = socket.data.userId as string;
    const byId = typeof payload?.callId === "string";
    const callId = byId ? payload.callId : getUserActiveCallId(callerId);
    const session = callId ? getCallSession(callId) : undefined;
    if (!session || session.callerId !== callerId || session.callerSocketId !== socket.id ||
      (!byId && (typeof payload?.attemptId !== "string" || payload.attemptId !== session.initiationAttemptId))) {
      return;
    }

    // Acceptance may already have committed while the caller was cancelling.
    if (session.status === "accepted") {
      endAcceptedCall(io, session, callerId, "caller_cancelled");
    } else if (session.status === "ringing") {
      cancelRingingCall(io, session);
    }
  });

  const terminate = (reason: "hangup" | "media_failed" | "ice_recovery_exhausted") => (
    payload: { callId: string; recoveryToken?: string; generation?: number },
    acknowledge?: (response: EndCallResponse) => void,
  ) => {
    const reply = typeof acknowledge === "function" ? acknowledge : undefined;
    if (typeof payload?.callId !== "string" || (reason !== "hangup" &&
      (typeof payload.generation !== "number" || !Number.isSafeInteger(payload.generation) || payload.generation < 0))) {
      reply?.({ success: false, reason: "invalid_payload" });
      return;
    }
    const userId = socket.data.userId as string;
    if (!userId || !socket.connected) {
      reply?.({ success: false, reason: "unauthorized" });
      return;
    }
    const session = getCallSession(payload.callId);
    if (!session) {
      reply?.({ success: true, outcome: "already_ended" });
      return;
    }

    const role = session.callerId === userId ? "caller" :
      session.receiverId === userId ? "receiver" : null;
    if (!role) {
      reply?.({ success: false, reason: "unauthorized" });
      return;
    }
    if (session.status !== "accepted") {
      reply?.({ success: false, reason: "call_not_accepted" });
      return;
    }
    const boundId = role === "caller" ? session.callerSocketId : session.receiverSocketId;
    const recovery = role === "caller" ? session.callerRecovery : session.receiverRecovery;
    if (boundId !== socket.id || recovery?.disconnectedAt) {
      if (!recovery || !payload.recoveryToken ||
        !verifyRecoveryToken(payload.recoveryToken, recovery.tokenHash)) {
        reply?.({ success: false, reason: "unauthorized" });
        return;
      }
      if (!recovery.disconnectedAt) {
        reply?.({ success: false, reason: "participant_still_connected" });
        return;
      }
      if (!remainingRecoveryMs(recovery)) {
        reply?.({ success: false, reason: "recovery_period_expired" });
        return;
      }
    }

    if (reason !== "hangup") {
      if (!limit(userId, "mediaReport")) {
        reply?.({ success: false, reason: "rate_limited" });
        return;
      }
      const generation = session.mediaNegotiation?.generation ?? 0;
      if (payload.generation !== generation) {
        reply?.({ success: false, reason: "stale_generation", generation });
        return;
      }
    }
    endAcceptedCall(io, session, userId, reason, socket.id);
    reply?.({ success: true, outcome: "ended" });
  };

  socket.on("call:end", terminate("hangup"));
  socket.on("call:media-failed", terminate("media_failed"));
  socket.on("call:ice-recovery-exhausted", terminate("ice_recovery_exhausted"));
  registerCallMediaHandlers(io, socket, limit);

  socket.on(
    "call:recover",
    (
      payload: RecoverCallPayload,
      acknowledge: (response: RecoverCallResponse) => void,
    ) => {
      if (typeof acknowledge !== "function") return;

      try {
        const userId = socket.data.userId as string;
        if (!socket.connected || !userId) {
          acknowledge({ success: false, reason: "unauthorized" });
          return;
        }
        if (!limit(userId, "recover")) {
          acknowledge({ success: false, reason: "rate_limited" });
          return;
        }

        // 1. Validate payload
        if (
          !payload ||
          typeof payload.callId !== "string" ||
          typeof payload.recoveryToken !== "string" ||
          !/^[a-f0-9]{64}$/i.test(payload.recoveryToken)
        ) {
          acknowledge({
            success: false,
            reason: "invalid_payload",
          });
          return;
        }

        const { callId, recoveryToken } = payload;

        // 2. Find existing call session
        const session = getCallSession(callId);

        if (!session) {
          acknowledge({
            success: false,
            reason: "call_not_found",
          });
          return;
        }

        // 3. Only accepted calls can be recovered
        if (session.status !== "accepted" || !session.acceptedAt) {
          acknowledge({
            success: false,
            reason: "call_not_accepted",
          });
          return;
        }

        // 4. Identify authenticated participant
        let participant: CallParticipant;

        if (session.callerId === userId) {
          participant = "caller";
        } else if (session.receiverId === userId) {
          participant = "receiver";
        } else {
          acknowledge({
            success: false,
            reason: "unauthorized",
          });
          return;
        }

        const recovery =
          participant === "caller"
            ? session.callerRecovery
            : session.receiverRecovery;

        // 5. Verify recovery token
        if (
          !recovery ||
          !verifyRecoveryToken(recoveryToken, recovery.tokenHash)
        ) {
          acknowledge({
            success: false,
            reason: "invalid_recovery_token",
          });
          return;
        }

        const oldSocketId =
          participant === "caller"
            ? session.callerSocketId
            : session.receiverSocketId;

        const otherRecovery =
          participant === "caller"
            ? session.receiverRecovery
            : session.callerRecovery;

        const otherParticipant = getParticipantAvailability(otherRecovery);
        const response: RecoverCallResponse = {
          success: true,
          callId,
          participant,
          acceptedAt: session.acceptedAt.toISOString(),
          isOtherParticipantDisconnected: otherParticipant.status === "disconnected",
          otherParticipant,
        };

        // 6. Handle duplicate recovery requests
        if (!recovery.disconnectedAt) {
          if (oldSocketId === socket.id) {
            acknowledge(response);
            return;
          }

          acknowledge({
            success: false,
            reason: "participant_still_connected",
          });
          return;
        }

        // 7. Validate recovery deadline
        const recoveredAt = new Date();
        const remaining = remainingRecoveryMs(recovery);
        if (!remaining) {
          acknowledge({
            success: false,
            reason: "recovery_period_expired",
          });
          return;
        }
        const elapsed = getDisconnectGracePeriod() - remaining;

        // 8. Replace the disconnected socket ID
        if (participant === "caller") {
          session.callerSocketId = socket.id;
        } else {
          if (oldSocketId) {
            session.receiverSocketIds.delete(oldSocketId);
          }

          session.receiverSocketId = socket.id;
          session.receiverSocketIds.add(socket.id);
        }

        // 9. Clear recovery state and timeout
        recovery.disconnectedAt = null;
        delete recovery.disconnectExpiresAt;

        clearParticipantDisconnectTimeout(callId, participant);

        // 10. Find the other participant
        const otherSocketId =
          participant === "caller"
            ? session.receiverSocketId
            : session.callerSocketId;

        // 11. Confirm successful recovery
        acknowledge(response);

        // 12. Notify the other participant
        if (otherSocketId && otherParticipant.status === "connected") {
          const event: CallParticipantReconnectedEvent = {
            callId,
            userId,
            participant,
            reconnectedAt: recoveredAt.toISOString(),
          };
          io.to(otherSocketId).emit("call:participant-reconnected", event);
        }

        console.log("Call recovered successfully:", {
          callId,
          participant,
          oldSocketId,
          newSocketId: socket.id,
          disconnectedDurationMs: elapsed,
        });
      } catch (error) {
        console.error("Call recovery error:", error);

        acknowledge({
          success: false,
          reason: "internal_error",
        });
      }
    },
  );
};

export const handleCallSocketDisconnect = (io: Server, socket: Socket) => {
  const userId = socket.data.userId as string;

  if (!userId) return;

  const callId = getUserActiveCallId(userId);
  if (!callId) return;

  const session = getCallSession(callId);
  if (!session) return;

  const isCaller =
    session.callerId === userId && session.callerSocketId === socket.id;

  const isAcceptedReceiver =
    session.receiverId === userId && session.receiverSocketId === socket.id;

  const isRingingReceiver =
    session.receiverId === userId && session.receiverSocketIds.has(socket.id);

  console.log("[Call Disconnect]", {
    callId,
    status: session.status,
    socketId: socket.id,
    isCaller,
    isAcceptedReceiver,
    isRingingReceiver,
  });

  // Remove the disconnected receiver device
  session.receiverSocketIds.delete(socket.id);

  // CASE 1: Accepted call
  if (session.status === "accepted") {
    if (isCaller) {
      handleAcceptedCallDisconnect(io, session, "caller");
    } else if (isAcceptedReceiver) {
      handleAcceptedCallDisconnect(io, session, "receiver");
    }

    return;
  }

  // Only ringing calls remain
  if (session.status !== "ringing") return;

  // CASE 2: Caller disconnects while ringing
  if (isCaller) {
    cancelRingingCall(io, session, "caller_disconnected");

    return;
  }

  // CASE 3: Receiver disconnects while ringing
  if (isRingingReceiver) {
    // Other receiver devices are still available
    if (session.receiverSocketIds.size > 0) {
      return;
    }

    const endedAt = finalizeCallSession(session, "missed", "receiver_disconnected", userId);
    io.to(session.callerSocketId).emit("call:unavailable", {
      callId,
      receiverId: userId,
      endedAt: endedAt.toISOString(),
      reason: "receiver_disconnected",
    });
  }
};

const handleAcceptedCallDisconnect = (
  io: Server,
  session: CallSession,
  participant: CallParticipant,
) => {
  const recovery =
    participant === "caller"
      ? session.callerRecovery
      : session.receiverRecovery;

  if (!recovery) return;

  // Prevent duplicate disconnection timers.
  if (recovery.disconnectedAt) return;

  const disconnectedAt = new Date();

  recovery.disconnectedAt = disconnectedAt;
  delete session.mediaConnectedReports?.[participant];

  const disconnectedUserId =
    participant === "caller" ? session.callerId : session.receiverId;

  const otherSocketId =
    participant === "caller"
      ? session.receiverSocketId
      : session.callerSocketId;

  const callId = session.callId;

  const gracePeriod = getDisconnectGracePeriod();
  const deadline = performance.now() + gracePeriod;
  recovery.disconnectExpiresAt = deadline;

  if (otherSocketId) {
    const event: CallParticipantDisconnectedEvent = {
      callId,
      userId: disconnectedUserId,
      participant,
      disconnectedAt: disconnectedAt.toISOString(),
      recoveryDeadline: new Date(getRecoveryDeadline(disconnectedAt)).toISOString(),
      gracePeriod,
      remainingMs: remainingRecoveryMs(recovery),
    };
    io.to(otherSocketId).emit("call:participant-disconnected", event);
  }

  startParticipantDisconnectTimeout(callId, participant, deadline, () => {
    const currentSession = getCallSession(callId);

    if (!currentSession || currentSession.status !== "accepted") {
      return;
    }

    const currentRecovery =
      participant === "caller"
        ? currentSession.callerRecovery
        : currentSession.receiverRecovery;

    // Ignore a stale timeout after recovery.
    if (currentRecovery?.disconnectedAt !== disconnectedAt) {
      return;
    }

    endAcceptedCall(io, currentSession, disconnectedUserId, "participant_disconnected");

    console.log("Call ended after disconnect grace period:", callId);
  });

  console.log("Participant disconnected:", {
    callId,
    participant,
    gracePeriod,
  });
};
