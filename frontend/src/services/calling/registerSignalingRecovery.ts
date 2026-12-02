import type { Socket } from "socket.io-client";
import type { CallState } from "@/redux/slices/CallSlice";
import { callRecoveryService } from "./CallRecoveryService";
import { canRecoverCall } from "./canRecoverCall";

type Participant = "caller" | "receiver";
type Availability =
  | { status: "connected"; disconnectedAt: null; recoveryDeadline: null }
  | { status: "disconnected"; disconnectedAt: string; recoveryDeadline: string };
type RecoverResponse =
  | {
      success: true;
      callId: string;
      participant: Participant;
      otherParticipant: Availability;
    }
  | { success: false; reason: string };

const LOCAL_RECOVERY_WINDOW = 25_000;
const ACK_TIMEOUT = 1_500;
const RETRY_DELAY = 1_000;
const MAX_ATTEMPTS = 8;
const REMOTE_DEADLINE_ALLOWANCE = 2_000;

interface RecoveryWindow {
  callId: string;
  deadline: number;
  attempts: number;
  deadlineTimer: ReturnType<typeof setTimeout>;
}

export const registerSignalingRecovery = (
  socket: Socket,
  getCall: () => CallState,
  update: (changes: Partial<CallState>) => void,
  fail: (callId: string, reason: string, notifyServer: boolean) => void,
  onSignalingReady: () => void,
) => {
  let window: RecoveryWindow | null = null;
  let pending: { socketId: string } | null = null;
  let retryTimer: ReturnType<typeof setTimeout> | undefined;
  let remoteTimer: ReturnType<typeof setTimeout> | undefined;

  const clearLocal = () => {
    if (window) clearTimeout(window.deadlineTimer);
    window = null;
    pending = null;
    clearTimeout(retryTimer);
    retryTimer = undefined;
  };

  const clearRemote = () => {
    clearTimeout(remoteTimer);
    remoteTimer = undefined;
  };

  const clear = () => {
    clearLocal();
    clearRemote();
  };

  const applyPeer = (callId: string, availability: Availability) => {
    clearRemote();
    update({
      remoteSignalingStatus: availability.status,
      remoteRecoveryDeadline: availability.recoveryDeadline,
    });
    if (availability.status === "connected") return;

    const deadline = Date.parse(availability.recoveryDeadline);
    const delay = Number.isFinite(deadline)
      ? Math.min(
          LOCAL_RECOVERY_WINDOW,
          Math.max(0, deadline - Date.now() + REMOTE_DEADLINE_ALLOWANCE),
        )
      : LOCAL_RECOVERY_WINDOW;
    const timer = setTimeout(() => {
      if (remoteTimer !== timer || getCall().callId !== callId) return;
      fail(callId, "remote_recovery_deadline_expired", true);
    }, delay);
    remoteTimer = timer;
  };

  const recover = () => {
    const current = window;
    const socketId = socket.id;
    if (!current || pending || !socket.connected || !socketId) return;

    const call = getCall();
    if (call.callId !== current.callId || !canRecoverCall(call)) return;
    const credentials = callRecoveryService.getCredentials();
    if (!credentials || credentials.callId !== current.callId) return;

    if (Date.now() >= current.deadline || current.attempts >= MAX_ATTEMPTS) {
      fail(current.callId, "signaling_recovery_exhausted", true);
      return;
    }

    const attempt = { socketId };
    pending = attempt;
    current.attempts++;
    update({ recoveryAttempt: current.attempts });
    console.info("Attempting call signaling recovery", {
      callId: current.callId,
      attempt: current.attempts,
    });

    socket.volatile.timeout(ACK_TIMEOUT).emit(
      "call:recover",
      { callId: current.callId, recoveryToken: credentials.token },
      (error: Error | null, response?: RecoverResponse) => {
        if (
          window !== current ||
          pending !== attempt ||
          socket.id !== attempt.socketId ||
          !socket.connected ||
          getCall().callId !== current.callId
        ) return;
        pending = null;

        if (Date.now() >= current.deadline) {
          fail(current.callId, "signaling_recovery_deadline_expired", true);
          return;
        }

        // The server may still be detecting the previous socket's disconnect.
        if (error || !response || (!response.success && response.reason === "participant_still_connected")) {
          if (current.attempts >= MAX_ATTEMPTS) {
            fail(current.callId, "signaling_recovery_exhausted", true);
            return;
          }
          retryTimer = setTimeout(() => {
            retryTimer = undefined;
            if (window === current && socket.id === attempt.socketId) recover();
          }, RETRY_DELAY);
          return;
        }

        if (!response.success) {
          fail(current.callId, response.reason, false);
          return;
        }

        const expectedRole = getCall().direction === "outgoing" ? "caller" : "receiver";
        if (response.callId !== current.callId || response.participant !== expectedRole || !response.otherParticipant) {
          fail(current.callId, "invalid_recovery_response", true);
          return;
        }

        clearLocal();
        applyPeer(current.callId, response.otherParticipant);
        update({ signalingStatus: "connected", recoveryFailure: null });
        console.info("Call signaling recovered", {
          callId: current.callId,
          remoteStatus: response.otherParticipant.status,
        });
        onSignalingReady();
      },
    );
  };

  const preserve = (callId: string) => {
    pending = null;
    clearTimeout(retryTimer);
    retryTimer = undefined;
    // An acknowledgement will reconcile peer changes missed while we are offline.
    clearRemote();
    if (window?.callId === callId) return;

    clearLocal();
    const deadline = Date.now() + LOCAL_RECOVERY_WINDOW;
    const deadlineTimer = setTimeout(() => {
      if (window?.deadlineTimer !== deadlineTimer || getCall().callId !== callId) return;
      fail(callId, "signaling_recovery_deadline_expired", true);
    }, LOCAL_RECOVERY_WINDOW);
    window = { callId, deadline, attempts: 0, deadlineTimer };
    update({
      signalingStatus: "reconnecting",
      recoveryAttempt: 0,
      recoveryFailure: null,
    });
    console.info("Call signaling interrupted", { callId });
  };

  const isCurrentPeer = (callId: string, role: Participant) => {
    const call = getCall();
    return call.callId === callId &&
      canRecoverCall(call) &&
      call.signalingStatus === "connected" &&
      role === (call.direction === "outgoing" ? "receiver" : "caller");
  };

  const onPeerDisconnected = (event: {
    callId: string;
    participant: Participant;
    disconnectedAt: string;
    recoveryDeadline: string;
  }) => {
    if (!isCurrentPeer(event.callId, event.participant)) return;
    applyPeer(event.callId, {
      status: "disconnected",
      disconnectedAt: event.disconnectedAt,
      recoveryDeadline: event.recoveryDeadline,
    });
  };

  const onPeerReconnected = (event: { callId: string; participant: Participant }) => {
    if (!isCurrentPeer(event.callId, event.participant)) return;
    applyPeer(event.callId, {
      status: "connected", disconnectedAt: null, recoveryDeadline: null,
    });
    onSignalingReady();
  };

  return { clear, preserve, recover, onPeerDisconnected, onPeerReconnected };
};
