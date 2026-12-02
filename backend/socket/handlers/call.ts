import { Server, Socket } from "socket.io";
import { userSocketIds } from "../services/userSocketIds";
import {
  clearCallTimeout,
  createCallSession,
  getCallSession,
  getUserActiveCallId,
  removeCallSession,
  startCallTimeout,
} from "../services/callSessionManager";
import type {
  CallParticipant,
  CallParticipantAvailability,
  CallParticipantDisconnectedEvent,
  CallParticipantReconnectedEvent,
  CallSession,
  RecoverCallPayload,
  RecoverCallResponse,
} from "../../types/call.types";
import {
  generateRecoveryToken,
  verifyRecoveryToken,
} from "../../utils/callRecoveryToken";
import {
  clearParticipantDisconnectTimeout,
  getDisconnectGracePeriod,
  startParticipantDisconnectTimeout,
} from "../services/callDisconnectManager";

interface InitiateCallPayload {
  receiverId: string;
  type: "audio" | "video";
}
interface AcceptCallPayload {
  callId: string;
}
interface CallOfferPayload {
  callId: string;
  offer: {
    type: "offer";
    sdp: string;
  };
}
interface CallAnswerPayload {
  callId: string;
  answer: {
    type: "answer";
    sdp: string;
  };
}
interface CallIceCandidatePayload {
  callId: string;
  candidate: {
    candidate: string;
    sdpMid: string | null;
    sdpMLineIndex: number | null;
    usernameFragment?: string | null;
  };
}
const getRecoveryDeadline = (disconnectedAt: Date): number =>
  disconnectedAt.getTime() + getDisconnectGracePeriod();

const getParticipantAvailability = (
  disconnectedAt: Date | null | undefined,
): CallParticipantAvailability => {
  if (!disconnectedAt) {
    return { status: "connected", disconnectedAt: null, recoveryDeadline: null };
  }

  return {
    status: "disconnected",
    disconnectedAt: disconnectedAt.toISOString(),
    recoveryDeadline: new Date(getRecoveryDeadline(disconnectedAt)).toISOString(),
  };
};

export const registerCallHandlers = (io: Server, socket: Socket) => {
  socket.on("call:initiate", (payload: InitiateCallPayload) => {
    try {
      const callerId = socket.data.userId as string;

      if (
        !payload ||
        typeof payload.receiverId !== "string" ||
        !["audio", "video"].includes(payload.type)
      ) {
        socket.emit("call:error", {
          message: "Invalid call request",
        });
        return;
      }

      const { receiverId, type } = payload;

      // Get all connected sockets of the receiver
      const receiverSockets = userSocketIds.get(receiverId);

      if (!receiverSockets || receiverSockets.size === 0) {
        socket.emit("call:unavailable", { receiverId });
        return;
      }

      const result = createCallSession({
        callerId,
        receiverId,
        callerSocketId: socket.id,
        receiverSocketIds: receiverSockets,
        type,
      });

      if (!result.success) {
        socket.emit("call:failed", {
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

        currentSession.status = "missed";
        currentSession.endedAt = new Date();

        // Notify caller
        io.to(currentSession.callerSocketId).emit("call:timeout", {
          callId: currentSession.callId,
          receiverId: currentSession.receiverId,
        });

        // Notify all receiver devices
        for (const receiverSocketId of currentSession.receiverSocketIds) {
          io.to(receiverSocketId).emit("call:missed", {
            callId: currentSession.callId,
            callerId: currentSession.callerId,
          });
        }

        removeCallSession(session.callId);
      });

      // Notify the caller that the call request was created
      socket.emit("call:initiated", {
        callId: session.callId,
        receiverId,
        type,
        status: session.status,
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
        message: "Unable to initiate call",
      });
    }
  });

  socket.on("call:accept", (payload: AcceptCallPayload) => {
    try {
      const receiverId = socket.data.userId as string;

      if (!payload || typeof payload.callId !== "string") {
        socket.emit("call:error", {
          message: "Invalid call acceptance request",
        });
        return;
      }

      const session = getCallSession(payload.callId);

      if (!session) {
        socket.emit("call:failed", {
          reason: "call_not_found",
        });
        return;
      }

      // Only the intended receiver can accept
      if (session.receiverId !== receiverId) {
        socket.emit("call:failed", {
          reason: "unauthorized",
        });
        return;
      }

      // Only a device that received this call can accept it
      if (!session.receiverSocketIds.has(socket.id)) {
        socket.emit("call:failed", {
          reason: "invalid_device",
        });
        return;
      }

      // Prevent multiple devices from accepting the same call
      if (session.status !== "ringing") {
        socket.emit("call:failed", {
          reason: "call_already_handled",
        });
        return;
      }
      clearCallTimeout(session.callId);
      // Mark the call as accepted
      session.status = "accepted";
      session.receiverSocketId = socket.id;
      session.acceptedAt = new Date();
      const receiverRecovery = generateRecoveryToken();

      session.receiverRecovery = {
        tokenHash: receiverRecovery.tokenHash,
        disconnectedAt: null,
      };
      // Notify caller
      io.to(session.callerSocketId).emit("call:accepted", {
        callId: session.callId,
        receiverId,
        receiverSocketId: socket.id,
        acceptedAt: session.acceptedAt,
      });

      // Confirm acceptance to the accepting device
      socket.emit("call:accepted-confirmed", {
        callId: session.callId,
        callerId: session.callerId,
        type: session.type,
        acceptedAt: session.acceptedAt,
        recoveryToken: receiverRecovery.token,
      });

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
          message: "Invalid rejection request",
        });
        return;
      }

      const session = getCallSession(payload.callId);

      if (!session) {
        socket.emit("call:failed", { reason: "call_not_found" });
        return;
      }

      // Only the intended receiver can reject
      if (
        session.receiverId !== receiverId ||
        !session.receiverSocketIds.has(socket.id)
      ) {
        socket.emit("call:failed", { reason: "unauthorized" });
        return;
      }

      // Reject only while the call is ringing
      if (session.status !== "ringing") {
        socket.emit("call:failed", {
          reason: "call_already_handled",
        });
        return;
      }
      clearCallTimeout(session.callId);
      session.status = "rejected";
      session.endedAt = new Date();

      // Notify caller
      io.to(session.callerSocketId).emit("call:rejected", {
        callId: session.callId,
        receiverId,
        rejectedAt: session.endedAt,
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
        rejectedAt: session.endedAt,
      });
      removeCallSession(session.callId);
    } catch (error) {
      console.error("Call rejection error:", error);

      socket.emit("call:error", {
        message: "Unable to reject call",
      });
    }
  });

  // Cancel an outgoing call
  socket.on("call:cancel", (payload: { callId: string }) => {
    try {
      const callerId = socket.data.userId as string;

      if (!payload || typeof payload.callId !== "string") {
        socket.emit("call:error", {
          message: "Invalid cancellation request",
        });
        return;
      }

      const session = getCallSession(payload.callId);

      if (!session) {
        socket.emit("call:failed", { reason: "call_not_found" });
        return;
      }

      // Only the original caller socket can cancel
      if (
        session.callerId !== callerId ||
        session.callerSocketId !== socket.id
      ) {
        socket.emit("call:failed", { reason: "unauthorized" });
        return;
      }

      // Cancellation is allowed only while ringing
      if (session.status !== "ringing") {
        socket.emit("call:failed", {
          reason: "call_already_handled",
        });
        return;
      }
      clearCallTimeout(session.callId);
      session.status = "cancelled";
      session.endedAt = new Date();

      // Notify all receiver devices
      for (const receiverSocketId of session.receiverSocketIds) {
        io.to(receiverSocketId).emit("call:cancelled", {
          callId: session.callId,
          callerId,
          cancelledAt: session.endedAt,
        });
      }

      // Confirm cancellation to caller
      socket.emit("call:cancelled-confirmed", {
        callId: session.callId,
      });

      removeCallSession(session.callId);
    } catch (error) {
      console.error("Call cancellation error:", error);

      socket.emit("call:error", {
        message: "Unable to cancel call",
      });
    }
  });

  socket.on("call:end", (payload: { callId: string }) => {
    try {
      const userId = socket.data.userId as string;

      if (!payload || typeof payload.callId !== "string") {
        socket.emit("call:error", {
          message: "Invalid call termination request",
        });
        return;
      }

      const session = getCallSession(payload.callId);

      if (!session) {
        socket.emit("call:failed", {
          reason: "call_not_found",
        });
        return;
      }

      // Verify that the request comes from an actual call participant
      const isCaller =
        session.callerId === userId && session.callerSocketId === socket.id;

      const isReceiver =
        session.receiverId === userId && session.receiverSocketId === socket.id;

      if (!isCaller && !isReceiver) {
        socket.emit("call:failed", {
          reason: "unauthorized",
        });
        return;
      }

      // Only accepted calls can be ended through this event
      if (session.status !== "accepted") {
        socket.emit("call:failed", {
          reason: "call_not_accepted",
        });
        return;
      }

      clearCallTimeout(session.callId);

      session.status = "ended";
      session.endedAt = new Date();

      const durationSeconds = session.acceptedAt
        ? Math.floor(
            (session.endedAt.getTime() - session.acceptedAt.getTime()) / 1000,
          )
        : 0;

      const endedPayload = {
        callId: session.callId,
        endedBy: userId,
        endedAt: session.endedAt,
        durationSeconds,
      };

      // Notify caller and accepted receiver
      io.to(session.callerSocketId).emit("call:ended", endedPayload);

      if (session.receiverSocketId) {
        io.to(session.receiverSocketId).emit("call:ended", endedPayload);
      }

      removeCallSession(session.callId);
    } catch (error) {
      console.error("Call termination error:", error);

      socket.emit("call:error", {
        message: "Unable to end call",
      });
    }
  });

  // Relay caller's SDP offer to the accepted receiver
  socket.on("call:offer", (payload: CallOfferPayload) => {
    try {
      const callerId = socket.data.userId as string;

      if (
        !payload ||
        typeof payload.callId !== "string" ||
        !payload.offer ||
        payload.offer.type !== "offer" ||
        typeof payload.offer.sdp !== "string"
      ) {
        socket.emit("call:error", {
          message: "Invalid WebRTC offer",
        });
        return;
      }

      const session = getCallSession(payload.callId);

      if (!session) {
        socket.emit("call:failed", {
          reason: "call_not_found",
        });
        return;
      }

      // Only the original caller device can send the offer
      if (
        session.callerId !== callerId ||
        session.callerSocketId !== socket.id
      ) {
        socket.emit("call:failed", {
          reason: "unauthorized",
        });
        return;
      }

      // Offers are allowed only after the call is accepted
      if (session.status !== "accepted" || !session.receiverSocketId) {
        socket.emit("call:failed", {
          reason: "call_not_accepted",
        });
        return;
      }

      // Forward offer to the device that accepted the call
      io.to(session.receiverSocketId).emit("call:offer", {
        callId: session.callId,
        callerId,
        offer: payload.offer,
      });

      socket.emit("call:offer-sent", {
        callId: session.callId,
      });
    } catch (error) {
      console.error("WebRTC offer relay error:", error);

      socket.emit("call:error", {
        message: "Unable to send WebRTC offer",
      });
    }
  });

  // Relay receiver's SDP answer to the caller
  socket.on("call:answer", (payload: CallAnswerPayload) => {
    try {
      const receiverId = socket.data.userId as string;

      if (
        !payload ||
        typeof payload.callId !== "string" ||
        !payload.answer ||
        payload.answer.type !== "answer" ||
        typeof payload.answer.sdp !== "string"
      ) {
        socket.emit("call:error", {
          message: "Invalid WebRTC answer",
        });
        return;
      }

      const session = getCallSession(payload.callId);

      if (!session) {
        socket.emit("call:failed", {
          reason: "call_not_found",
        });
        return;
      }

      // Only the device that accepted the call can send the answer
      if (
        session.receiverId !== receiverId ||
        session.receiverSocketId !== socket.id
      ) {
        socket.emit("call:failed", {
          reason: "unauthorized",
        });
        return;
      }

      if (session.status !== "accepted") {
        socket.emit("call:failed", {
          reason: "call_not_accepted",
        });
        return;
      }

      // Forward answer to caller
      io.to(session.callerSocketId).emit("call:answer", {
        callId: session.callId,
        receiverId,
        answer: payload.answer,
      });

      socket.emit("call:answer-sent", {
        callId: session.callId,
      });
    } catch (error) {
      console.error("WebRTC answer relay error:", error);

      socket.emit("call:error", {
        message: "Unable to send WebRTC answer",
      });
    }
  });

  socket.on("call:ice-candidate", (payload: CallIceCandidatePayload) => {
    try {
      const userId = socket.data.userId as string;

      if (
        !payload ||
        typeof payload.callId !== "string" ||
        !payload.candidate ||
        typeof payload.candidate.candidate !== "string"
      ) {
        socket.emit("call:error", {
          message: "Invalid ICE candidate",
        });
        return;
      }

      const session = getCallSession(payload.callId);

      if (!session) {
        socket.emit("call:failed", {
          reason: "call_not_found",
        });
        return;
      }

      if (session.status !== "accepted") {
        socket.emit("call:failed", {
          reason: "call_not_accepted",
        });
        return;
      }

      const isCaller =
        session.callerId === userId && session.callerSocketId === socket.id;

      const isReceiver =
        session.receiverId === userId && session.receiverSocketId === socket.id;

      if (!isCaller && !isReceiver) {
        socket.emit("call:failed", {
          reason: "unauthorized",
        });
        return;
      }

      // Determine the other participant's accepted socket
      const targetSocketId = isCaller
        ? session.receiverSocketId
        : session.callerSocketId;

      io.to(targetSocketId!).emit("call:ice-candidate", {
        callId: session.callId,
        candidate: payload.candidate,
      });

      socket.emit("call:ice-candidate-sent", {
        callId: session.callId,
      });
    } catch (error) {
      console.error("ICE candidate relay error:", error);

      socket.emit("call:error", {
        message: "Unable to relay ICE candidate",
      });
    }
  });

  socket.on(
    "call:recover",
    (
      payload: RecoverCallPayload,
      acknowledge: (response: RecoverCallResponse) => void,
    ) => {
      if (typeof acknowledge !== "function") return;

      try {
        const userId = socket.data.userId as string;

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

        const otherParticipant = getParticipantAvailability(
          otherRecovery?.disconnectedAt,
        );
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
        if (recoveredAt.getTime() >= getRecoveryDeadline(recovery.disconnectedAt)) {
          acknowledge({
            success: false,
            reason: "recovery_period_expired",
          });
          return;
        }
        const elapsed = recoveredAt.getTime() - recovery.disconnectedAt.getTime();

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
    clearCallTimeout(callId);

    session.status = "cancelled";
    session.endedAt = new Date();

    io.to(Array.from(session.receiverSocketIds)).emit("call:cancelled", {
      callId,
      callerId: userId,
      reason: "caller_disconnected",
    });

    removeCallSession(callId);

    return;
  }

  // CASE 3: Receiver disconnects while ringing
  if (isRingingReceiver) {
    // Other receiver devices are still available
    if (session.receiverSocketIds.size > 0) {
      return;
    }

    clearCallTimeout(callId);

    session.status = "missed";
    session.endedAt = new Date();

    io.to(session.callerSocketId).emit("call:unavailable", {
      callId,
      receiverId: userId,
      reason: "receiver_disconnected",
    });

    removeCallSession(callId);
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

  const disconnectedUserId =
    participant === "caller" ? session.callerId : session.receiverId;

  const otherSocketId =
    participant === "caller"
      ? session.receiverSocketId
      : session.callerSocketId;

  const callId = session.callId;

  const gracePeriod = getDisconnectGracePeriod();
  const deadline = getRecoveryDeadline(disconnectedAt);

  if (otherSocketId) {
    const event: CallParticipantDisconnectedEvent = {
      callId,
      userId: disconnectedUserId,
      participant,
      disconnectedAt: disconnectedAt.toISOString(),
      recoveryDeadline: new Date(deadline).toISOString(),
      gracePeriod,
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

    const endedAt = new Date();

    currentSession.status = "ended";
    currentSession.endedAt = endedAt;

    const durationSeconds = currentSession.acceptedAt
      ? Math.max(
          0,
          Math.floor(
            (endedAt.getTime() - currentSession.acceptedAt.getTime()) / 1000,
          ),
        )
      : 0;

    const payload = {
      callId,
      endedBy: disconnectedUserId,
      endedAt,
      durationSeconds,
      reason: "participant_disconnected",
    };

    io.to(currentSession.callerSocketId).emit("call:ended", payload);

    if (currentSession.receiverSocketId) {
      io.to(currentSession.receiverSocketId).emit("call:ended", payload);
    }

    removeCallSession(callId);

    console.log("Call ended after disconnect grace period:", callId);
  });

  console.log("Participant disconnected:", {
    callId,
    participant,
    gracePeriod,
  });
};
