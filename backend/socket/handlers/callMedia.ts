import type { Server, Socket } from "socket.io";
import type {
  CallEndReason,
  CallMediaCandidate,
  CallMediaReference,
  CallParticipant,
  CallSession,
} from "../../types/call.types";
import { getCallSession, reportCallMediaConnected } from "../services/callSessionManager";
import { checkCallRate, type CheckCallRate, type CallRateCategory } from "../services/callRateLimiter";

type MediaError =
  | "invalid_payload"
  | "unauthorized"
  | "signaling_unavailable"
  | "stale_generation"
  | "generation_conflict"
  | "rate_limited"
  | "candidate_limit";
type Acknowledge = (result: { success: true } | { success: false; reason: MediaError }) => void;
const MAX_CANDIDATES = 128;

type ReportedMediaFailure = Extract<CallEndReason, "media_failed" | "ice_recovery_exhausted">;

export const registerCallMediaHandlers = (
  io: Server,
  socket: Socket,
  limit: CheckCallRate,
  onMediaFailure: (session: CallSession, reason: ReportedMediaFailure) => void,
) => {
  const getBinding = (callId: string) => {
    const session = getCallSession(callId);
    if (!session || session.status !== "accepted" || !session.receiverSocketId) return;

    const userId = socket.data.userId;
    let role: CallParticipant;
    if (session.callerId === userId && session.callerSocketId === socket.id) {
      role = "caller";
    } else if (session.receiverId === userId && session.receiverSocketId === socket.id) {
      role = "receiver";
    } else {
      return;
    }

    const peerId = role === "caller" ? session.receiverSocketId : session.callerSocketId;
    const ready = socket.connected && !session.callerRecovery.disconnectedAt &&
      session.receiverRecovery?.disconnectedAt === null &&
      io.sockets.sockets.has(peerId);
    const recovery = role === "caller" ? session.callerRecovery : session.receiverRecovery;
    const localReady = socket.connected && recovery?.disconnectedAt === null;
    return { session, role, peerId, ready, localReady };
  };

  const register = <T extends CallMediaReference>(
    name: string,
    category: CallRateCategory,
    handle: (payload: T, binding: { session: CallSession; role: CallParticipant; peerId: string }) => MediaError | void,
    requiresPeer = true,
  ) => {
    socket.on(name, (payload: T, ack?: Acknowledge) => {
      const reply = typeof ack === "function" ? ack : undefined;
      const userId = socket.data.userId;
      if (typeof userId !== "string" || !limit(userId, category)) {
        reply?.({ success: false, reason: typeof userId === "string" ? "rate_limited" : "unauthorized" });
        return;
      }
      if (!payload || typeof payload.callId !== "string" ||
        !Number.isSafeInteger(payload.generation) || payload.generation < 0) {
        reply?.({ success: false, reason: "invalid_payload" });
        return;
      }
      const binding = getBinding(payload.callId);
      const reason = !binding ? "unauthorized" :
        !(requiresPeer ? binding.ready : binding.localReady) ? "signaling_unavailable" : handle(payload, binding);
      if (reason) reply?.({ success: false, reason });
      else reply?.({ success: true });
    });
  };

  register<CallMediaReference & { offer: { type: "offer"; sdp: string } }>(
    "call:offer", "sdp", ({ callId, generation, offer }, { session, role, peerId }) => {
      if (role !== "caller") return "unauthorized";
      if (!generation || offer?.type !== "offer" || typeof offer.sdp !== "string" ||
        !offer.sdp.length || offer.sdp.length > 65_536) return "invalid_payload";

      const current = session.mediaNegotiation;
      if (current && generation < current.generation) return "stale_generation";
      if (current?.generation === generation) {
        if (current.offer.sdp !== offer.sdp) return "generation_conflict";
        return;
      }

      session.mediaNegotiation = {
        generation,
        offer: { type: "offer", sdp: offer.sdp },
        candidates: { caller: new Map(), receiver: new Map() },
      };
      io.to(peerId).emit("call:offer", { callId, generation, offer: session.mediaNegotiation.offer });
    },
  );

  register<CallMediaReference & { answer: { type: "answer"; sdp: string } }>(
    "call:answer", "sdp", ({ callId, generation, answer }, { session, role, peerId }) => {
      if (role !== "receiver") return "unauthorized";
      if (answer?.type !== "answer" || typeof answer.sdp !== "string" ||
        !answer.sdp.length || answer.sdp.length > 65_536) return "invalid_payload";

      const current = session.mediaNegotiation;
      if (!current || current.generation !== generation) return "stale_generation";
      if (current.answer) {
        if (current.answer.sdp !== answer.sdp) return "generation_conflict";
        return;
      }

      current.answer = { type: "answer", sdp: answer.sdp };
      io.to(peerId).emit("call:answer", { callId, generation, answer: current.answer });
    },
  );

  register<CallMediaReference & { candidate: CallMediaCandidate }>(
    "call:ice-candidate", "ice", ({ callId, generation, candidate }, { session, role, peerId }) => {
      if (typeof candidate?.candidate !== "string" || candidate.candidate.length > 2_048 ||
        (candidate.sdpMid != null && (typeof candidate.sdpMid !== "string" || candidate.sdpMid.length > 128)) ||
        (candidate.sdpMLineIndex != null && (!Number.isInteger(candidate.sdpMLineIndex) ||
          candidate.sdpMLineIndex < 0 || candidate.sdpMLineIndex > 65_535)) ||
        (candidate.usernameFragment != null && (typeof candidate.usernameFragment !== "string" ||
          candidate.usernameFragment.length > 256))) return "invalid_payload";

      const current = session.mediaNegotiation;
      if (!current || current.generation !== generation || (role === "receiver" && !current.answer)) {
        return "stale_generation";
      }

      const normalized: CallMediaCandidate = {
        candidate: candidate.candidate,
        sdpMid: candidate.sdpMid ?? null,
        sdpMLineIndex: candidate.sdpMLineIndex ?? null,
        usernameFragment: candidate.usernameFragment ?? null,
      };
      const key = JSON.stringify(normalized);
      const candidates = current.candidates[role];
      if (candidates.has(key)) return;
      if (candidates.size >= MAX_CANDIDATES) return "candidate_limit";
      candidates.set(key, normalized);
      io.to(peerId).emit("call:ice-candidate", { callId, generation, candidate: normalized });
    },
  );

  register<CallMediaReference & { requestId: number }>(
    "call:request-media-recovery", "restart", ({ callId, generation, requestId }, { session, role, peerId }) => {
      if (role !== "receiver") return "unauthorized";
      if (!Number.isSafeInteger(requestId) || requestId < 1) return "invalid_payload";
      if (generation !== (session.mediaNegotiation?.generation ?? 0)) return "stale_generation";
      io.to(peerId).emit("call:request-media-recovery", { callId, generation, requestId });
    },
  );

  register<CallMediaReference>("call:media-connected", "mediaReport", ({ generation }, { session, role }) => {
    if (generation !== session.mediaNegotiation?.generation) return "stale_generation";
    if (!session.mediaNegotiation.answer) return "invalid_payload";
    reportCallMediaConnected(session, generation, role, socket.id);
  });

  const registerMediaFailure = (event: string, reason: ReportedMediaFailure, minimumGeneration: number) =>
    register<CallMediaReference>(event, "mediaReport", ({ generation }, { session }) => {
      if (generation !== (session.mediaNegotiation?.generation ?? 0)) return "stale_generation";
      if (generation < minimumGeneration) return "invalid_payload";
      onMediaFailure(session, reason);
    }, false);

  registerMediaFailure("call:media-failed", "media_failed", 0);
  registerMediaFailure("call:ice-recovery-exhausted", "ice_recovery_exhausted", 2);

  register<CallMediaReference>("call:sync-media", "replay", ({ callId }, { session, role }) => {
    const current = session.mediaNegotiation;
    if (!current) return;

    const { generation, offer, answer, candidates } = current;
    if (role === "receiver") socket.emit("call:offer", { callId, generation, offer });
    else if (answer) socket.emit("call:answer", { callId, generation, answer });

    const peerRole = role === "caller" ? "receiver" : "caller";
    for (const candidate of candidates[peerRole].values()) {
      socket.emit("call:ice-candidate", { callId, generation, candidate });
    }
  });
};
