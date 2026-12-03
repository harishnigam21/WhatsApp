import type { Socket } from "socket.io-client";
import type { Dispatch, UnknownAction } from "@reduxjs/toolkit";
import { CallState, setCall } from "./slices/CallSlice";
import { webRTCService } from "@/services/webrtc/WebRTCService";
import {
  ICE_REFRESH_MARGIN_SECONDS,
  IceRelayUnavailableError,
  iceConfigurationService,
  isIceAuthenticationError,
  type IceConfiguration,
} from "@/services/webrtc/IceConfigurationService";
import { getAudioCallStats } from "@/services/webrtc/getAudioCallStats";
import type { MediaFailureEvent } from "@/services/calling/registerPendingCallEnd";

interface WebRTCStore {
  dispatch: Dispatch<UnknownAction>;
  getState: () => unknown;
}

interface Reference {
  callId: string;
  generation: number;
}

type Description = { type: "offer" | "answer"; sdp: string };
type Offer = Reference & { offer: Description };
type Candidate = Reference & { candidate: RTCIceCandidateInit };
type MediaAck = { success: true } | { success: false; reason: string };

interface Delivery {
  acknowledged: boolean;
  attempts: number;
  pending?: { socketId: string };
}

interface Exchange {
  generation: number;
  invalid?: boolean;
  local?: Description;
  localApplied: boolean;
  remote?: Description;
  remoteApplied: boolean;
  descriptionDelivery: Delivery;
  connectedDelivery: Delivery;
  candidates: Map<string, { candidate: RTCIceCandidateInit; delivery: Delivery }>;
  completeAt?: number;
}

interface Recovery {
  id: number;
  deadline: number;
  restartAt: number;
  forced: boolean;
  attempts: number;
  nextAttemptAt: number;
  requestedAt: number;
}

interface Session {
  callId: string;
  caller: boolean;
  pc?: RTCPeerConnection;
  iceTransportPolicy: RTCIceTransportPolicy;
  iceExpiresAt: number | null;
  iceRenewAt: number;
  renewingIce: boolean;
  exchange?: Exchange;
  offer?: Offer;
  incoming: Map<number, Map<string, { candidate: RTCIceCandidateInit; applied: boolean }>>;
  recovery?: Recovery;
  recoveryId: number;
  lastRemoteRequest?: { generation: number; requestId: number };
  initialDeadline: number;
  syncAt: number;
  busy: boolean;
  queued: boolean;
  timer: ReturnType<typeof setInterval>;
}

const INITIAL_TIMEOUT = 30_000;
const PASSIVE_WAIT = 4_000;
const RECOVERY_TIMEOUT = 32_000;
const RESTART_TIMEOUT = 8_000;
const SETTLE_TIME = 1_200;
const MAX_RESTARTS = 3;
const MAX_CANDIDATES = 128;
const MAX_DELIVERIES = 5;
const ACK_TIMEOUT = 1_500;
const RENEWAL_RECHECK_MS = 30_000;

const newDelivery = (): Delivery => ({ acknowledged: false, attempts: 0 });

const candidateKey = (value: RTCIceCandidateInit) =>
  JSON.stringify([value.candidate, value.sdpMid, value.sdpMLineIndex, value.usernameFragment]);

const username = (candidate: RTCIceCandidateInit) =>
  candidate.usernameFragment || /(?:^|\s)ufrag\s+(\S+)/.exec(candidate.candidate ?? "")?.[1];

const hasUsername = (sdp: string, value: string) =>
  sdp.split(/\r?\n/).includes("a=ice-ufrag:" + value);

const isHealthy = (pc?: RTCPeerConnection) =>
  pc?.connectionState === "connected" &&
  (pc.iceConnectionState === "connected" || pc.iceConnectionState === "completed");

const isDescription = (value: RTCSessionDescriptionInit, type: Description["type"]): value is Description =>
  value?.type === type && typeof value.sdp === "string" && value.sdp.length > 0;

export const registerWebRTCHandlers = (
  socket: Socket,
  store: WebRTCStore,
  onFailure: (callId: string, reason: string, failure: { event: MediaFailureEvent; generation: number }) => void,
) => {
  let session: Session | undefined;
  const getCall = () => (store.getState() as { call: CallState }).call;
  const update = (changes: Partial<CallState>) => store.dispatch(setCall(changes));
  const isCurrent = (current: Session) => {
    const call = getCall();
    return session === current && call.callId === current.callId &&
      (call.status === "connecting" || call.status === "connected");
  };
  const ready = () => {
    const call = getCall();
    return socket.connected && call.signalingStatus === "connected" &&
      call.remoteSignalingStatus === "connected";
  };

  const cleanup = () => {
    const current = session;
    session = undefined;
    if (current) {
      clearInterval(current.timer);
      current.incoming.clear();
      current.exchange?.candidates.clear();
      current.exchange = undefined;
      current.offer = undefined;
      current.pc = undefined;
      current.recovery = undefined;
    }
    webRTCService.cleanup();
  };

  const fail = (current: Session, reason: string, event: MediaFailureEvent = "call:media-failed") => {
    if (!isCurrent(current)) return;
    onFailure(current.callId, reason, { event, generation: current.exchange?.generation ?? 0 });
  };

  const failRecoveryDeadline = (current: Session) =>
    fail(current, "Media recovery deadline expired",
      (current.recovery?.attempts ?? 0) >= MAX_RESTARTS ? "call:ice-recovery-exhausted" : "call:media-failed");

  const failIceRecoveryExhausted = (current: Session) =>
    fail(current, "ICE restart attempts exhausted", "call:ice-recovery-exhausted");

  const beginRecovery = (current: Session, reason: string | null, wait: number, forced = false) => {
    const now = performance.now();
    if (!current.recovery) {
      current.recovery = {
        id: ++current.recoveryId,
        deadline: now + RECOVERY_TIMEOUT,
        restartAt: now + wait,
        forced,
        attempts: 0,
        nextAttemptAt: now,
        requestedAt: -Infinity,
      };
      update({ iceRestartAttempts: 0 });
      if (reason) update({ mediaRecoveryFailure: reason });
    } else {
      current.recovery.restartAt = Math.min(current.recovery.restartAt, now + wait);
      current.recovery.forced ||= forced;
      if (reason) update({ mediaRecoveryFailure: reason });
    }
    showRecovery(current);
  };

  const showRecovery = (current: Session) => {
    const recovery = current.recovery;
    if (!recovery) return;
    update({
      mediaRecoveryStatus: !ready() ? "waiting_for_signaling" :
        recovery.attempts > 0 || performance.now() >= recovery.restartAt ? "restarting" : "passive",
    });
  };

  const newExchange = (current: Session, generation: number) => {
    const exchange: Exchange = {
      generation,
      localApplied: false,
      remoteApplied: false,
      descriptionDelivery: newDelivery(),
      connectedDelivery: newDelivery(),
      candidates: new Map(),
    };
    current.exchange = exchange;
    for (const old of current.incoming.keys()) {
      if (old < generation) current.incoming.delete(old);
    }
    if (generation > 1 && current.recovery) {
      current.recovery.attempts++;
      current.recovery.nextAttemptAt = performance.now() + RESTART_TIMEOUT;
    }
    update({
      negotiationGeneration: generation,
      iceRestartAttempts: current.recovery?.attempts ?? 0,
    });
    return exchange;
  };

  const observe = (current: Session, pc: RTCPeerConnection) => {
    if (!isCurrent(current)) return;
    update({
      mediaConnectionState: pc.connectionState,
      iceConnectionState: pc.iceConnectionState,
      sdpSignalingState: pc.signalingState,
    });
    if (pc.connectionState === "closed" || pc.iceConnectionState === "closed") {
      fail(current, "Peer connection closed unexpectedly");
      return;
    }
    if (isHealthy(pc)) {
      current.initialDeadline = Infinity;
      update({ status: "connected", connectedAt: getCall().connectedAt ?? new Date().toISOString() });
    } else if (pc.iceConnectionState === "failed" || pc.connectionState === "failed") {
      beginRecovery(current, "WebRTC connectivity failed", 0);
    } else if (pc.iceConnectionState === "disconnected" || pc.connectionState === "disconnected") {
      beginRecovery(current, null, PASSIVE_WAIT);
    }
    kick(current);
  };

  const trackIceConfiguration = (current: Session, config: IceConfiguration) => {
    current.iceExpiresAt = config.expiresAt;
    if (config.expiresAt === null) {
      current.iceRenewAt = Infinity;
    } else {
      const remaining = config.expiresAt - Date.now() / 1000;
      const margin = remaining > ICE_REFRESH_MARGIN_SECONDS
        ? ICE_REFRESH_MARGIN_SECONDS : remaining / 2;
      current.iceRenewAt = (config.expiresAt - margin) * 1000;
    }
    update({ iceConfigurationSource: config.source });
  };

  const getIceConfiguration = (current: Session) =>
    iceConfigurationService.get({ requireTurn: current.iceTransportPolicy === "relay" });

  const ensurePeer = async (current: Session) => {
    if (current.pc) return current.pc;
    await webRTCService.initializeLocalStream();
    if (!isCurrent(current)) return;
    const config = await getIceConfiguration(current);
    if (!isCurrent(current)) return;
    const pc = webRTCService.createPeerConnection({
      iceServers: config.iceServers,
      iceTransportPolicy: current.iceTransportPolicy,
    });
    current.pc = pc;
    trackIceConfiguration(current, config);
    const onState = () => observe(current, pc);
    pc.onconnectionstatechange = onState;
    pc.oniceconnectionstatechange = onState;
    pc.onsignalingstatechange = onState;
    webRTCService.setOnIceCandidate((candidate) => {
      const exchange = current.exchange;
      if (!isCurrent(current) || !exchange?.local) return;

      const fragment = username(candidate);
      if (fragment && !hasUsername(exchange.local.sdp, fragment)) return;
      if (!fragment && exchange.generation > 1) {
        // Older browsers may omit the fragment. Only relay candidates already
        // represented in the local SDP for this exchange.
        const localSdp = pc.localDescription?.sdp;
        const localFragment = /^a=ice-ufrag:(.+)$/m.exec(exchange.local.sdp)?.[1];
        if (!localSdp || !localFragment || !hasUsername(localSdp, localFragment) ||
          !candidate.candidate || !localSdp.split(/\r?\n/).includes("a=" + candidate.candidate)) return;
      }

      const key = candidateKey(candidate);
      if (!exchange.candidates.has(key) && exchange.candidates.size < MAX_CANDIDATES) {
        exchange.candidates.set(key, { candidate, delivery: newDelivery() });
        kick(current);
      }
    });
    onState();
    return pc;
  };

  const configureRestart = (current: Session, pc: RTCPeerConnection, config: IceConfiguration) => {
    try {
      pc.setConfiguration({ ...pc.getConfiguration(), iceServers: config.iceServers });
    } catch {
      throw new Error("Could not update ICE servers for media recovery");
    }
    trackIceConfiguration(current, config);
  };

  const renewActiveIce = async (current: Session, pc: RTCPeerConnection) => {
    if (!isCurrent(current) || current.recovery || current.renewingIce ||
      !isHealthy(pc) || !ready() || Date.now() < current.iceRenewAt ||
      current.iceExpiresAt === null) return;

    current.renewingIce = true;
    current.iceRenewAt = Date.now() + RENEWAL_RECHECK_MS;
    try {
      const config = await iceConfigurationService.get({ allowFallback: false });
      if (!isCurrent(current) || current.recovery || !ready() ||
        config.expiresAt === null || config.expiresAt <= current.iceExpiresAt) return;
      // A healthy direct pair can keep carrying media without a new allocation.
      const usesRelay = current.iceTransportPolicy === "relay" ||
        (await getAudioCallStats(pc)).localType === "relay";
      if (!usesRelay || !isCurrent(current) || current.recovery ||
        !isHealthy(pc) || !ready()) return;
      beginRecovery(current, null, 0, true);
      kick(current);
    } catch (error) {
      if (isIceAuthenticationError(error)) fail(current, error.message);
    } finally {
      current.renewingIce = false;
    }
  };

  const send = (
    current: Session,
    exchange: Exchange,
    event: string,
    data: object,
    delivery: Delivery,
  ) => {
    const socketId = socket.id;
    if (!socketId || delivery.acknowledged || delivery.pending?.socketId === socketId ||
      delivery.attempts >= MAX_DELIVERIES) return;

    const pending = { socketId };
    delivery.pending = pending;
    delivery.attempts++;
    const isConnectedReport = delivery === exchange.connectedDelivery;
    const sender = isConnectedReport ? socket.volatile : socket;
    sender.timeout(ACK_TIMEOUT).emit(
      event, { callId: current.callId, generation: exchange.generation, ...data },
      (error: Error | null, ack?: MediaAck) => {
        if (!isCurrent(current) || current.exchange !== exchange ||
          socket.id !== socketId || delivery.pending !== pending) return;
        delivery.pending = undefined;
        if (!error && ack?.success) {
          delivery.acknowledged = true;
          kick(current);
        } else if (!error && ack?.success === false &&
          ack.reason !== "signaling_unavailable" && ack.reason !== "rate_limited") {
          // A newer offer may already be on its way to this receiver.
          delivery.attempts = MAX_DELIVERIES;
          if (!isConnectedReport) update({ mediaRecoveryFailure: ack.reason });
        }
      },
    );
  };

  const publish = (current: Session, exchange: Exchange) => {
    if (!ready() || !exchange.localApplied || !exchange.local) return;
    const type = exchange.local.type;
    send(current, exchange, "call:" + type, { [type]: exchange.local }, exchange.descriptionDelivery);
    if (!exchange.descriptionDelivery.acknowledged) return;
    for (const { candidate, delivery } of exchange.candidates.values()) {
      send(current, exchange, "call:ice-candidate", { candidate }, delivery);
    }
  };

  const createOffer = async (current: Session, restart: boolean) => {
    const pc = await ensurePeer(current);
    if (!pc || !isCurrent(current) || !ready()) return;
    const config = restart ? await getIceConfiguration(current) : undefined;
    if (!isCurrent(current) || !ready()) return;
    if (pc.signalingState === "have-local-offer") {
      await pc.setLocalDescription({ type: "rollback" });
      if (!isCurrent(current) || !ready()) return;
    }

    const exchange = newExchange(current, (current.exchange?.generation ?? 0) + 1);
    if (config) {
      configureRestart(current, pc, config);
      pc.restartIce();
      console.info("Starting ICE restart", { callId: current.callId, generation: exchange.generation });
    }
    const offer = await pc.createOffer();
    if (!isCurrent(current)) return;
    if (!isDescription(offer, "offer")) throw new Error("Invalid local offer");
    exchange.local = offer;
    await pc.setLocalDescription(offer);
    if (isCurrent(current)) exchange.localApplied = true;
  };

  const answerOffer = async (current: Session, { generation, offer }: Offer) => {
    const pc = await ensurePeer(current);
    if (!pc || !isCurrent(current) || !ready()) return;
    const config = generation > 1 && current.exchange ? await getIceConfiguration(current) : undefined;
    if (!isCurrent(current) || !ready() || current.offer?.generation !== generation) return;
    current.offer = undefined;
    if (generation > 1) beginRecovery(current, null, 0, true);
    const exchange = newExchange(current, generation);
    if (config) configureRestart(current, pc, config);
    exchange.remote = offer;
    await pc.setRemoteDescription(offer);
    if (!isCurrent(current)) return;
    exchange.remoteApplied = true;
    const answer = await pc.createAnswer();
    if (!isCurrent(current)) return;
    if (!isDescription(answer, "answer")) throw new Error("Invalid local answer");
    exchange.local = answer;
    await pc.setLocalDescription(answer);
    if (isCurrent(current)) exchange.localApplied = true;
  };

  const applyRemote = async (current: Session, exchange: Exchange) => {
    const pc = current.pc;
    if (!pc || !exchange.remote) return;
    if (!exchange.remoteApplied) {
      await pc.setRemoteDescription(exchange.remote);
      if (!isCurrent(current)) return;
      exchange.remoteApplied = true;
    }
    const candidates = current.incoming.get(exchange.generation);
    if (!candidates) return;
    for (const entry of candidates.values()) {
      if (!isCurrent(current) || !ready()) return;
      if (entry.applied) continue;
      entry.applied = true;
      const fragment = username(entry.candidate);
      if (fragment && !hasUsername(exchange.remote.sdp, fragment)) continue;
      try {
        await pc.addIceCandidate(entry.candidate);
      } catch {
        if (isCurrent(current) && process.env.NODE_ENV === "development") {
          console.warn("Could not apply ICE candidate", { generation: exchange.generation });
        }
      }
    }
  };

  const drive = async (current: Session) => {
    const now = performance.now();
    const healthy = isHealthy(current.pc);
    if (current.recovery && now >= current.recovery.deadline) {
      failRecoveryDeadline(current);
      return;
    }
    if (healthy && current.recovery && !current.recovery.attempts && !current.recovery.forced) {
      current.recovery = undefined;
      update({ mediaRecoveryStatus: "idle" });
    }
    showRecovery(current);
    if (!ready()) return;

    if (current.offer && !current.caller) {
      if (current.offer.generation > (current.exchange?.generation ?? 0)) {
        if ((current.recovery?.attempts ?? 0) >= MAX_RESTARTS) {
          failIceRecoveryExhausted(current);
          return;
        }
        await answerOffer(current, current.offer);
      } else {
        current.offer = undefined;
      }
    } else if (!current.exchange && current.caller) {
      await createOffer(current, false);
    }
    if (!isCurrent(current) || !ready()) return;

    const exchange = current.exchange;
    if (exchange && !exchange.invalid) {
      await applyRemote(current, exchange);
      if (!isCurrent(current) || !ready()) return;
      publish(current, exchange);
      if (exchange.remoteApplied && exchange.descriptionDelivery.acknowledged) {
        exchange.completeAt ??= performance.now();
        if (isHealthy(current.pc)) {
          send(current, exchange, "call:media-connected", {}, exchange.connectedDelivery);
        }
      }
    }

    const recovery = current.recovery;
    const time = performance.now();
    if (time >= current.syncAt && (exchange?.completeAt === undefined || recovery)) {
      current.syncAt = time + 3_000;
      socket.volatile.emit("call:sync-media", { callId: current.callId, generation: exchange?.generation ?? 0 });
    }
    if (!recovery) return;
    if (recovery.attempts && !exchange?.invalid && exchange?.completeAt !== undefined &&
      time >= exchange.completeAt + SETTLE_TIME && isHealthy(current.pc)) {
      current.recovery = undefined;
      update({ mediaRecoveryStatus: "idle" });
      console.info("ICE restart completed", { callId: current.callId, generation: exchange.generation });
      return;
    }
    if (time < recovery.restartAt || time < recovery.nextAttemptAt) return;
    if (recovery.attempts >= MAX_RESTARTS) {
      failIceRecoveryExhausted(current);
    } else if (current.caller) {
      await createOffer(current, !!exchange);
      if (isCurrent(current) && ready() && current.exchange) publish(current, current.exchange);
    } else if (time - recovery.requestedAt >= 1_500) {
      recovery.requestedAt = time;
      socket.volatile.emit("call:request-media-recovery", {
        callId: current.callId,
        generation: exchange?.generation ?? 0,
        requestId: recovery.id,
      });
    }
  };

  // Serialize browser SDP and ICE mutations, even when events arrive during an await.
  const kick = (current: Session) => {
    if (!isCurrent(current)) return;
    if (current.busy) {
      current.queued = true;
      return;
    }
    current.busy = true;
    void drive(current).catch((error: unknown) => {
      if (!isCurrent(current)) return;
      const reason = error instanceof Error ? error.message : "WebRTC negotiation failed";
      if (isIceAuthenticationError(error) || error instanceof IceRelayUnavailableError ||
        !current.pc || current.pc.signalingState === "closed") {
        fail(current, reason);
        return;
      }
      if (current.exchange) current.exchange.invalid = true;
      beginRecovery(current, reason, 0, true);
      if (current.recovery) current.recovery.nextAttemptAt = performance.now() + 1_000;
    }).finally(() => {
      current.busy = false;
      if (current.queued) {
        current.queued = false;
        kick(current);
      }
    });
  };

  const prepareSession = (callId: string) => {
    if (session) return;
    const current: Session = {
      callId,
      caller: getCall().direction === "outgoing",
      iceTransportPolicy: webRTCService.getIceTransportPolicy(),
      iceExpiresAt: null,
      iceRenewAt: Infinity,
      renewingIce: false,
      incoming: new Map(),
      initialDeadline: performance.now() + INITIAL_TIMEOUT,
      recoveryId: 0,
      syncAt: 0,
      busy: false,
      queued: false,
      timer: setInterval(() => {
        // The deadline also bounds browser operations that never settle.
        if (current.recovery && performance.now() >= current.recovery.deadline) {
          failRecoveryDeadline(current);
        } else {
          if (!isHealthy(current.pc) && performance.now() >= current.initialDeadline && isCurrent(current)) {
            current.initialDeadline = Infinity;
            beginRecovery(current, "Initial WebRTC connection timed out", 0);
          }
          kick(current);
          if (current.pc && current.exchange?.completeAt !== undefined) {
            void renewActiveIce(current, current.pc);
          }
        }
      }, 500),
    };
    session = current;
    kick(current);
  };

  const onSignalingReady = () => {
    const current = session;
    if (!current || !isCurrent(current) || !ready()) return;
    const exchange = current.exchange;
    if (exchange) {
      // The server forgets a disconnected binding's observation until re-reported.
      exchange.connectedDelivery.pending = undefined;
      exchange.connectedDelivery = newDelivery();
      for (const delivery of [exchange.descriptionDelivery, ...Array.from(exchange.candidates.values(), (entry) => entry.delivery)]) {
        if (!delivery.acknowledged) {
          delivery.pending = undefined;
          delivery.attempts = 0;
        }
      }
    }
    socket.volatile.emit("call:sync-media", { callId: current.callId, generation: exchange?.generation ?? 0 });
    current.syncAt = performance.now() + 3_000;
    if (current.recovery?.attempts) {
      current.recovery.nextAttemptAt = performance.now() + RESTART_TIMEOUT;
    }
    kick(current);
  };

  const getSession = (reference: Reference) => {
    const current = session;
    if (current && isCurrent(current) && reference.callId === current.callId &&
      Number.isSafeInteger(reference.generation) && reference.generation >= 0) return current;
  };

  socket.on("call:offer", (data: Offer) => {
    const current = getSession(data);
    if (!current || current.caller || !isDescription(data.offer, "offer") ||
      data.generation <= Math.max(current.exchange?.generation ?? 0, current.offer?.generation ?? 0)) return;
    current.offer = data;
    kick(current);
  });

  socket.on("call:answer", (data: Reference & { answer: Description }) => {
    const current = getSession(data);
    const exchange = current?.exchange;
    if (!current?.caller || exchange?.generation !== data.generation ||
      exchange.remote || !isDescription(data.answer, "answer")) return;
    exchange.remote = data.answer;
    kick(current);
  });

  socket.on("call:ice-candidate", (data: Candidate) => {
    const current = getSession(data);
    if (!current || !data.generation || typeof data.candidate?.candidate !== "string") return;
    const activeGeneration = current.exchange?.generation ?? 0;
    if (data.generation < activeGeneration ||
      (current.caller && data.generation !== activeGeneration)) return;

    let candidates = current.incoming.get(data.generation);
    if (!candidates) {
      // Keep the active bucket and only the newest future bucket.
      for (const generation of current.incoming.keys()) {
        if (generation <= activeGeneration) continue;
        if (generation > data.generation) return;
        current.incoming.delete(generation);
      }
      candidates = new Map();
      current.incoming.set(data.generation, candidates);
    }
    const key = candidateKey(data.candidate);
    if (candidates.has(key) || candidates.size >= MAX_CANDIDATES) return;
    candidates.set(key, { candidate: data.candidate, applied: false });
    kick(current);
  });

  socket.on("call:request-media-recovery", (data: Reference & { requestId: number }) => {
    const current = getSession(data);
    if (!current?.caller || data.generation !== (current.exchange?.generation ?? 0)) return;
    const previous = current.lastRemoteRequest;
    if (previous?.generation === data.generation && previous.requestId >= data.requestId) return;
    current.lastRemoteRequest = data;
    beginRecovery(current, null, 0, true);
    kick(current);
  });

  const simulateIceRestart = () => {
    if (process.env.NODE_ENV !== "development" || !session || !isCurrent(session) ||
      !isHealthy(session.pc) || session.recovery) return;
    beginRecovery(session, null, 0, true);
    kick(session);
  };

  const simulateMediaFailure = (kind: "terminal" | "ice-exhausted") => {
    const current = session;
    const pc = current?.pc;
    if (process.env.NODE_ENV !== "development" || !current || !pc || !isCurrent(current) ||
      getCall().status !== "connected" || !isHealthy(pc) || current.recovery) return;

    if (kind === "ice-exhausted") {
      failIceRecoveryExhausted(current);
    } else if (kind === "terminal") {
      pc.close();
      // close() does not reliably dispatch a connection state event.
      observe(current, pc);
    }
  };

  return { cleanup, prepareSession, onSignalingReady, simulateIceRestart, simulateMediaFailure };
};
