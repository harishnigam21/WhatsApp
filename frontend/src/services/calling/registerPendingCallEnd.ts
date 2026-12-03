import type { Socket } from "socket.io-client";

export type MediaFailureEvent = "call:media-failed" | "call:ice-recovery-exhausted";

interface EndRequest {
  callId: string;
  boundSocketId?: string;
  token?: string;
  failure?: { event: MediaFailureEvent; generation: number };
}

type EndResponse =
  | { success: true; outcome: "ended" | "already_ended" }
  | { success: false; reason: string; generation?: number };

interface PendingEnd extends EndRequest {
  attempts: number;
  deadline: number;
  expiry: ReturnType<typeof setTimeout>;
  retry?: ReturnType<typeof setTimeout>;
  inFlight?: { socketId: string };
}

const WINDOW_MS = 25_000;
const ACK_TIMEOUT_MS = 1_500;
const RETRY_MS = 1_000;
const MAX_ATTEMPTS = 8;
const MAX_PENDING = 4;

export const registerPendingCallEnd = (socket: Socket) => {
  const pending = new Map<string, PendingEnd>();

  const remove = (callId: string) => {
    const request = pending.get(callId);
    if (!request) return;
    pending.delete(callId);
    clearTimeout(request.expiry);
    clearTimeout(request.retry);
    request.inFlight = undefined;
    request.token = undefined;
  };

  const send = (request: PendingEnd) => {
    const socketId = socket.id;
    if (!socket.connected || !socketId || pending.get(request.callId) !== request ||
      request.inFlight?.socketId === socketId) return;

    const needsToken = request.boundSocketId !== socketId;
    if ((needsToken && !request.token) || request.attempts >= MAX_ATTEMPTS ||
      performance.now() >= request.deadline) {
      remove(request.callId);
      return;
    }
    clearTimeout(request.retry);
    request.retry = undefined;
    const attempt = { socketId };
    request.inFlight = attempt;
    request.attempts++;

    // Avoid buffering a credential-bearing packet across a disconnect.
    const sender = needsToken ? socket.volatile : socket;
    sender.timeout(ACK_TIMEOUT_MS).emit(
      request.failure?.event ?? "call:end",
      {
        callId: request.callId,
        ...(request.failure ? { generation: request.failure.generation } : {}),
        ...(needsToken ? { recoveryToken: request.token } : {}),
      },
      (error: Error | null, response?: EndResponse) => {
        if (pending.get(request.callId) !== request || request.inFlight !== attempt ||
          socket.id !== attempt.socketId) return;
        request.inFlight = undefined;
        let retry = !!error || !response;
        if (!error && response && !response.success) {
          retry = ["participant_still_connected", "rate_limited"].includes(response.reason);
          if (request.failure && response.reason === "stale_generation" &&
            typeof response.generation === "number" && Number.isSafeInteger(response.generation) &&
            response.generation >= 0) {
            request.failure.generation = response.generation;
            retry = true;
          }
        }
        if (!retry || request.attempts >= MAX_ATTEMPTS) {
          remove(request.callId);
          return;
        }
        request.retry = setTimeout(() => send(request), RETRY_MS);
      },
    );
  };

  const queue = (data: EndRequest) => {
    if (pending.has(data.callId) || (!data.token && !data.boundSocketId)) return;
    if (pending.size >= MAX_PENDING) {
      const oldest = pending.keys().next().value;
      if (oldest !== undefined) remove(oldest);
    }
    const request: PendingEnd = {
      ...data,
      attempts: 0,
      deadline: performance.now() + WINDOW_MS,
      expiry: setTimeout(() => remove(data.callId), WINDOW_MS),
    };
    pending.set(data.callId, request);
    send(request);
  };

  const flush = () => pending.forEach(send);
  const clear = () => pending.forEach(({ callId }) => remove(callId));

  return { queue, flush, remove, clear, hasPending: () => pending.size > 0 };
};
