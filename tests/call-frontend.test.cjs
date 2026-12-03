"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");
const { fakeClock, deferred, settle } = require("./support.cjs");
const { registerCallSocketHandlers } = require("../frontend/src/redux/registerCallSocketHandlers.ts");
const { callRecoveryService: credentials } = require("../frontend/src/services/calling/CallRecoveryService.ts");
const { webRTCService: media } = require("../frontend/src/services/webrtc/WebRTCService.ts");
const { iceConfigurationService } = require("../frontend/src/services/webrtc/IceConfigurationService.ts");
const { getAudioCallStats } = require("../frontend/src/services/webrtc/getAudioCallStats.ts");
const { default: reducer } = require("../frontend/src/redux/slices/CallSlice.ts");

function fixture(t, { dynamicIce = false } = {}) {
  const clock = fakeClock(t);
  const routes = new Map();
  const sent = [];
  let call = reducer(undefined, { type: "init" });
  let createCount = 0;
  let closeCount = 0;
  const pipe = (event, data, ack) => sent.push({ event, data, ack });
  const socket = {
    id: "original", connected: true, emit: pipe, timeout: () => ({ emit: pipe }),
    on(event, handler) { assert.ok(!routes.has(event), event); routes.set(event, handler); },
  };
  socket.volatile = socket;
  const sdp = (type, fragment) => ({ type, sdp: "v=0\r\na=ice-ufrag:" + fragment + "\r\n" });
  const peer = {
    signalingState: "stable", connectionState: "new", iceConnectionState: "new",
    remote: [], candidates: [], restarts: 0, offers: 0, answers: 0,
    async createOffer() { return sdp("offer", "a" + ++this.offers); },
    async createAnswer() { return sdp("answer", "b" + ++this.answers); },
    async setLocalDescription(value) { this.localDescription = value; this.signalingState = value.type === "offer" ? "have-local-offer" : "stable"; },
    async setRemoteDescription(value) { this.remote.push(value); this.signalingState = value.type === "offer" ? "have-remote-offer" : "stable"; },
    async addIceCandidate(value) { this.candidates.push(value); },
    getConfiguration() { return this.configuration; },
    setConfiguration(value) { this.configuration = value; this.operations.push("configure"); },
    restartIce() { this.restarts++; this.operations.push("restart"); },
    close() { this.connectionState = "closed"; this.iceConnectionState = "closed"; },
    operations: [],
    change(value) { this.connectionState = value; this.iceConnectionState = value; this.oniceconnectionstatechange?.(); },
  };
  t.mock.method(media, "initializeLocalStream", async () => ({}));
  t.mock.method(media, "createPeerConnection", (configuration) => {
    createCount++;
    peer.configuration = { ...configuration, bundlePolicy: "max-bundle" };
    return peer;
  });
  t.mock.method(media, "cleanup", () => {
    iceConfigurationService.cancelPending();
    closeCount++;
  });
  iceConfigurationService.setUser("user");
  if (!dynamicIce) {
    t.mock.method(iceConfigurationService, "get", async () => ({
      iceServers: [{ urls: ["stun:stun.example.com"] }], expiresAt: null, source: "stun",
    }));
  }
  const dispatch = (action) => { call = reducer(call, action); };
  const update = (payload) => dispatch({ type: "call/setCall", payload });
  const controller = registerCallSocketHandlers(socket, { dispatch, getState: () => ({ call }) }, "user");
  t.after(() => {
    controller.disposeCall();
    credentials.clearCredentials();
    iceConfigurationService.setUser(null);
  });
  const receive = (event, data) => routes.get(event)(data);
  const last = (event) => sent.filter((item) => item.event === event).at(-1);
  const drop = () => { socket.connected = false; socket.id = undefined; receive("disconnect", "forced close"); };
  const connect = (id) => { socket.id = id; socket.connected = true; receive("connect"); };
  const boot = async (direction = "outgoing") => {
    if (direction === "outgoing") {
      update({ status: "initiating", direction, initiationAttemptId: "attempt", receiverId: "contact" });
      controller.sendInitiation("attempt", "contact", "audio");
      receive("call:initiated", { callId: "call", attemptId: "attempt", receiverId: "contact", type: "audio", recoveryToken: "fixture" });
      receive("call:accepted", { callId: "call", acceptedAt: new Date().toISOString() });
    } else {
      receive("call:incoming", { callId: "call", callerId: "contact", type: "audio", createdAt: new Date().toISOString() });
      controller.sendAcceptance("call", "fixture", "fixture-hash");
      receive("call:accepted-confirmed", { callId: "call", acceptedAt: new Date().toISOString() });
    }
    await settle();
  };
  const offer = (generation) => receive("call:offer", { callId: "call", generation, offer: sdp("offer", "a" + generation) });
  const answer = (generation) => receive("call:answer", { callId: "call", generation, answer: sdp("answer", "b" + generation) });
  const ack = (event) => last(event).ack(null, { success: true });
  const ice = (generation, fragment) => receive("call:ice-candidate", {
    callId: "call", generation, candidate: { candidate: "candidate:" + fragment, sdpMid: "0", usernameFragment: fragment },
  });
  const establish = async () => {
    await boot();
    ack("call:offer");
    answer(1);
    await settle();
    peer.change("connected");
    await settle();
  };
  const available = { status: "connected", recoveryDeadline: null, disconnectedAt: null };
  const recoveryAck = (otherParticipant = available) => ({
    success: true, callId: "call", participant: "caller", acceptedAt: new Date().toISOString(), otherParticipant,
  });
  return {
    clock, receive, sent, last, drop, connect, boot, establish, sdp, ice, ack, answer, offer,
    peer, controller, update, recoveryAck,
    get call() { return call; }, get createCount() { return createCount; }, get closeCount() { return closeCount; },
  };
}

function dynamicTurnResponse(ttl = 130) {
  const expiresAt = Math.floor(Date.now() / 1000) + ttl;
  return Response.json({
    success: true,
    iceServers: [
      { urls: ["stun:stun.l.google.com:19302"] },
      {
        urls: ["turn:turn.example.com:3478?transport=udp"],
        username: `${expiresAt}:user`,
        credential: "/2QzgP9f0FtKNUxdILJctLwACBE=",
      },
    ],
    expiresAt,
  });
}

test("caller reports connected media after the answer, retries lost delivery and re-reports on a new binding", async (t) => {
  const f = fixture(t);
  await f.boot();
  f.ack("call:offer");
  f.peer.change("connected");
  await settle();
  assert.equal(f.last("call:media-connected"), undefined);
  f.answer(1);
  await settle();
  const lost = f.last("call:media-connected");
  assert.deepEqual(lost.data, { callId: "call", generation: 1 });
  lost.ack(new Error("timeout"));
  await f.clock.advance(500);
  const acknowledged = f.last("call:media-connected");
  assert.notEqual(acknowledged, lost);
  acknowledged.ack(null, { success: true });
  await f.clock.advance(1_000);
  assert.equal(f.last("call:media-connected"), acknowledged);
  const connectedAt = f.call.connectedAt;
  f.drop();
  f.connect("new-binding");
  f.last("call:recover").ack(null, f.recoveryAck());
  await settle();
  assert.notEqual(f.last("call:media-connected"), acknowledged);
  assert.deepEqual(f.last("call:media-connected").data, lost.data);
  assert.equal(f.call.connectedAt, connectedAt);
});

test("receiver waits for its answer acknowledgment and replaces a pending report on ICE restart", async (t) => {
  const f = fixture(t);
  await f.boot("incoming");
  f.offer(1);
  await settle();
  f.peer.change("connected");
  await settle();
  assert.equal(f.last("call:media-connected"), undefined);
  f.ack("call:answer");
  await settle();
  const old = f.last("call:media-connected");
  assert.equal(old.data.generation, 1);
  const connectedAt = f.call.connectedAt;
  f.offer(2);
  await settle();
  old.ack(null, { success: true });
  f.ack("call:answer");
  await settle();
  const restarted = f.last("call:media-connected");
  assert.deepEqual(restarted.data, { callId: "call", generation: 2 });
  assert.equal(f.call.connectedAt, connectedAt);
  f.controller.endCall();
  f.ack("call:end");
  restarted.ack(new Error("late timeout"));
  await f.clock.advance(2_000);
  assert.equal(f.last("call:media-connected"), restarted);
});

test("terminal media failure retries on a replacement socket without emitting a normal hang-up", async (t) => {
  const f = fixture(t);
  await f.establish();
  f.drop();
  f.peer.change("closed");
  assert.equal(f.call.status, "failed");
  f.controller.endCall();
  f.connect("replacement");
  const initial = f.last("call:media-failed");
  assert.deepEqual(initial.data, { callId: "call", generation: 1, recoveryToken: "fixture" });
  initial.ack(null, { success: false, reason: "stale_generation", generation: 2 });
  await f.clock.advance(1_000);
  assert.deepEqual(f.last("call:media-failed").data, { ...initial.data, generation: 2 });
  f.ack("call:media-failed");
  await f.clock.advance(1_000);
  assert.equal(f.last("call:end"), undefined);
  assert.equal(f.sent.filter(({ event }) => event === "call:media-failed").length, 2);
  assert.equal(f.clock.size, 0);
});

test("development media controls require an established call and use the normal failure delivery", async (t) => {
  const previousEnvironment = process.env.NODE_ENV;
  t.after(() => {
    if (previousEnvironment === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = previousEnvironment;
  });
  for (const [kind, event] of [
    ["terminal", "call:media-failed"],
    ["ice-exhausted", "call:ice-recovery-exhausted"],
  ]) {
    await t.test(kind, async (context) => {
      const f = fixture(context);
      process.env.NODE_ENV = "development";
      f.controller.simulateMediaFailure(kind);
      assert.equal(f.last(event), undefined);
      await f.establish();
      process.env.NODE_ENV = "production";
      f.controller.simulateMediaFailure(kind);
      assert.equal(f.call.status, "connected");
      assert.equal(f.last(event), undefined);
      process.env.NODE_ENV = "development";
      f.controller.simulateMediaFailure(kind);
      assert.equal(f.call.status, "failed");
      assert.deepEqual(f.last(event).data, { callId: "call", generation: 1 });
      assert.equal(f.last("call:end"), undefined);
      assert.equal(f.closeCount, 1);
      f.last(event).ack(new Error("timeout"));
      await f.clock.advance(1_000);
      f.ack(event);
      assert.equal(f.clock.size, 0);
    });
  }
});

function selectedPair(localType) {
  return new Map([
    ["transport", { type: "transport", selectedCandidatePairId: "pair" }],
    ["pair", { type: "candidate-pair", localCandidateId: "local", remoteCandidateId: "remote" }],
    ["local", { candidateType: localType }],
    ["remote", { candidateType: "srflx" }],
  ]);
}

test("receiver buffers early candidates and waits for ICE configuration before a forced relay peer", async (t) => {
  const f = fixture(t, { dynamicIce: true });
  const response = deferred();
  const policy = t.mock.method(media, "getIceTransportPolicy", () => "relay");
  t.mock.method(global, "fetch", () => response.promise);
  await f.boot("incoming");
  f.ice(1, "a1");
  f.offer(1);
  await settle();
  assert.equal(f.createCount, 0);
  policy.mock.mockImplementation(() => "all");
  response.resolve(dynamicTurnResponse());
  await settle();
  assert.equal(f.createCount, 1);
  assert.equal(f.peer.configuration.iceTransportPolicy, "relay");
  assert.equal(f.peer.configuration.iceServers.length, 2);
  assert.equal(f.peer.answers, 1);
  assert.equal(f.peer.candidates.length, 1);
});

test("ending a call during ICE fetch aborts it and a late reply cannot create a peer", async (t) => {
  const f = fixture(t, { dynamicIce: true });
  const response = deferred();
  let signal;
  t.mock.method(global, "fetch", (_path, options) => {
    signal = options.signal;
    return response.promise;
  });
  await f.boot();
  assert.equal(f.createCount, 0);
  f.controller.endCall();
  f.last("call:end").ack(null, { success: true });
  assert.equal(signal.aborted, true);
  response.resolve(dynamicTurnResponse());
  await settle();
  assert.equal(f.call.status, "ended");
  assert.equal(f.createCount, 0);
  assert.equal(f.clock.size, 0);
});

test("ICE restart waits for refreshed credentials before reconfiguring the same peer", async (t) => {
  const f = fixture(t, { dynamicIce: true });
  const refresh = deferred();
  let requests = 0;
  t.mock.method(global, "fetch", () => ++requests === 1
    ? Promise.resolve(dynamicTurnResponse()) : refresh.promise);
  await f.establish();
  const originalConnectedAt = f.call.connectedAt;
  const originalUsername = f.peer.configuration.iceServers[1].username;
  f.update({ isMuted: true });
  f.peer.change("disconnected");
  await f.clock.advance(10_000);
  assert.equal(requests, 1);
  // The passive restart used the original valid configuration at 4 seconds.
  assert.deepEqual(f.peer.operations, ["configure", "restart"]);
  f.peer.change("failed");
  await f.clock.advance(2_000);
  assert.equal(requests, 2);
  assert.equal(f.peer.restarts, 1);
  refresh.resolve(dynamicTurnResponse());
  await settle();
  assert.deepEqual(f.peer.operations, ["configure", "restart", "configure", "restart"]);
  assert.notEqual(f.peer.configuration.iceServers[1].username, originalUsername);
  assert.equal(f.peer.configuration.bundlePolicy, "max-bundle");
  assert.equal(f.peer.configuration.iceTransportPolicy, "all");
  assert.equal(f.createCount, 1);
  assert.equal(f.call.connectedAt, originalConnectedAt);
  assert.equal(f.call.isMuted, true);
});

test("long call renewal refreshes a relay pair through existing recovery and leaves a direct pair connected", async (t) => {
  for (const candidateType of ["host", "relay"]) {
    await t.test(candidateType, async (context) => {
      const f = fixture(context, { dynamicIce: true });
      const fetch = context.mock.method(global, "fetch", async () => dynamicTurnResponse());
      f.peer.getStats = async () => selectedPair(candidateType);
      await f.establish();
      const originalConnectedAt = f.call.connectedAt;
      const originalUsername = f.peer.configuration.iceServers[1].username;
      await f.clock.advance(9_999);
      assert.equal(fetch.mock.callCount(), 1);
      await f.clock.advance(1);
      assert.equal(fetch.mock.callCount(), 2);
      if (candidateType === "relay") {
        assert.deepEqual(f.peer.operations, ["configure", "restart"]);
        assert.notEqual(f.peer.configuration.iceServers[1].username, originalUsername);
        assert.equal(f.last("call:offer").data.generation, 2);
        f.ack("call:offer");
        f.answer(2);
        await settle();
        await f.clock.advance(1_500);
        assert.equal(f.call.mediaRecoveryStatus, "idle");
        assert.equal(f.last("call:media-connected").data.generation, 2);
      } else {
        assert.deepEqual(f.peer.operations, []);
        assert.equal(f.peer.configuration.iceServers[1].username, originalUsername);
        assert.equal(f.last("call:media-connected").data.generation, 1);
      }
      assert.equal(f.createCount, 1);
      assert.equal(f.call.connectedAt, originalConnectedAt);
      f.controller.endCall();
      f.last("call:end").ack(null, { success: true });
      await f.clock.advance(120_000);
      assert.equal(fetch.mock.callCount(), 2);
    });
  }
});

test("receiver relay renewal requests caller recovery and applies the new servers before answering", async (t) => {
  const f = fixture(t, { dynamicIce: true });
  const fetch = t.mock.method(global, "fetch", async () => dynamicTurnResponse());
  f.peer.getStats = async () => selectedPair("relay");
  await f.boot("incoming");
  f.offer(1);
  await settle();
  f.ack("call:answer");
  f.peer.change("connected");
  await settle();
  const originalUsername = f.peer.configuration.iceServers[1].username;
  await f.clock.advance(10_000);
  assert.equal(fetch.mock.callCount(), 2);
  assert.equal(f.last("call:request-media-recovery").data.generation, 1);
  assert.deepEqual(f.peer.operations, []);
  f.ice(2, "a2");
  f.offer(2);
  await settle();
  assert.equal(f.createCount, 1);
  assert.equal(f.peer.restarts, 0);
  assert.deepEqual(f.peer.operations, ["configure"]);
  assert.notEqual(f.peer.configuration.iceServers[1].username, originalUsername);
  assert.equal(f.last("call:answer").data.generation, 2);
  assert.equal(f.peer.candidates[0].usernameFragment, "a2");
});

test("forced relay unavailability and unauthorized renewal use the call failure path", async (t) => {
  await t.test("forced relay", async (context) => {
    const f = fixture(context, { dynamicIce: true });
    context.mock.method(media, "getIceTransportPolicy", () => "relay");
    context.mock.method(global, "fetch", async () => new Response(null, { status: 503 }));
    await f.boot();
    assert.equal(f.createCount, 0);
    assert.equal(f.call.status, "failed");
    assert.match(f.call.error, /Forced TURN/);
  });
  await t.test("unauthorized renewal", async (context) => {
    const f = fixture(context, { dynamicIce: true });
    let requests = 0;
    context.mock.method(global, "fetch", async () => ++requests === 1
      ? dynamicTurnResponse() : new Response(null, { status: 403 }));
    await f.establish();
    await f.clock.advance(10_000);
    assert.equal(f.call.status, "failed");
    assert.match(f.call.error, /session expired/i);
    assert.equal(f.peer.restarts, 0);
  });
});

test("outgoing call, lost acknowledgement, independent peer recovery, passive media, duration and mute", async (t) => {
  const f = fixture(t);
  await f.establish();
  f.update({ isMuted: true });
  const connectedAt = f.call.connectedAt;
  f.drop();
  f.connect("new");
  f.last("call:recover").ack(new Error("timeout"));
  await f.clock.advance(1_000);
  assert.equal(f.call.recoveryAttempt, 2);
  const deadline = new Date(Date.now() + 20_000).toISOString();
  f.last("call:recover").ack(null, f.recoveryAck({
    status: "disconnected", remainingMs: 20_000, recoveryDeadline: deadline, disconnectedAt: new Date().toISOString(),
  }));
  assert.equal(f.call.signalingStatus, "connected");
  assert.equal(f.call.remoteSignalingStatus, "disconnected");
  f.receive("call:participant-reconnected", { callId: "call", participant: "receiver" });
  assert.equal(f.call.remoteSignalingStatus, "connected");
  f.peer.change("disconnected");
  await f.clock.advance(2_000);
  f.peer.change("connected");
  await settle();
  assert.equal(f.peer.restarts, 0);
  assert.equal(f.call.isMuted, true);
  assert.equal(f.call.connectedAt, connectedAt);
  f.controller.endCall();
  const endedAt = f.call.endedAt;
  await f.clock.advance(2_000);
  assert.equal(f.call.endedAt, endedAt);
  assert.equal(credentials.getCredentials(), null);
});

test("offline end wins against recovery ack and queues only the old call", async (t) => {
  const f = fixture(t);
  await f.establish();
  f.drop();
  f.connect("second");
  const recover = f.last("call:recover");
  f.drop();
  f.controller.endCall();
  assert.equal(f.call.status, "ended");
  assert.equal(f.closeCount, 1);
  assert.equal(credentials.getCredentials(), null);
  f.connect("third");
  const ended = f.last("call:end");
  assert.equal(ended.data.callId, "call");
  assert.equal(typeof ended.data.recoveryToken, "string");
  f.update({ status: "initiating", callId: null, initiationAttemptId: "new", receiverId: "contact" });
  recover.ack(null, f.recoveryAck());
  ended.ack(null, { success: true, outcome: "already_ended" });
  f.receive("call:ended", { callId: "call" });
  assert.equal(f.call.initiationAttemptId, "new");
  assert.equal(f.clock.size, 0);
});

test("terminal recovery rejection and logout invalidate all pending operations", async (t) => {
  const f = fixture(t);
  await f.establish();
  f.drop();
  f.connect("second");
  f.last("call:recover").ack(null, { success: false, reason: "call_not_found" });
  assert.equal(f.call.status, "failed");
  assert.equal(f.call.recoveryFailure, "call_not_found");
  assert.equal(f.clock.size, 0);
  await f.establish();
  f.drop();
  f.connect("third");
  const pending = f.last("call:recover");
  f.controller.disposeCall();
  pending.ack(null, f.recoveryAck());
  assert.equal(f.call.status, "ended");
  assert.equal(f.call.signalingStatus, "disconnected");
  assert.equal(f.clock.size, 0);
});

test("caller restarts in place, replays after signaling interruption and honors a receiver request once", async (t) => {
  const f = fixture(t);
  await f.boot();
  f.drop();
  f.connect("new");
  f.last("call:recover").ack(null, f.recoveryAck());
  await settle();
  assert.equal(f.last("call:offer").data.generation, 1);
  f.ack("call:offer");
  f.answer(1);
  f.peer.change("connected");
  await settle();
  const connectedAt = f.call.connectedAt;
  f.peer.change("failed");
  await settle();
  assert.equal(f.peer.restarts, 1);
  f.drop();
  f.connect("third");
  f.last("call:recover").ack(null, f.recoveryAck());
  await settle();
  assert.equal(f.last("call:offer").data.generation, 2);
  assert.equal(f.peer.restarts, 1);
  f.answer(1);
  f.ice(1, "b1");
  f.ice(2, "b2");
  f.ack("call:offer");
  f.answer(2);
  f.peer.change("connected");
  await f.clock.advance(2_000);
  assert.equal(f.peer.remote.length, 2);
  assert.deepEqual(f.peer.candidates.map((value) => value.usernameFragment), ["b2"]);
  const request = { callId: "call", generation: 2, requestId: 1 };
  f.receive("call:request-media-recovery", request);
  f.receive("call:request-media-recovery", request);
  await settle();
  assert.equal(f.peer.restarts, 2);
  assert.equal(f.createCount, 1);
  assert.equal(f.call.connectedAt, connectedAt);
  f.controller.endCall();
  f.answer(3);
  f.ice(3, "b3");
  await settle();
  assert.equal(f.peer.remote.length, 2);
  assert.equal(f.call.mediaRecoveryStatus, "idle");
});

test("incoming call queues early candidates and answers restarted SDP on the same peer", async (t) => {
  const f = fixture(t);
  await f.boot("incoming");
  f.ice(1, "a1");
  assert.equal(f.createCount, 0);
  f.offer(1);
  await settle();
  f.ack("call:answer");
  f.peer.change("connected");
  await settle();
  f.offer(1);
  f.ice(2, "wrong-generation");
  f.offer(2);
  f.ice(2, "a2");
  await settle();
  f.ack("call:answer");
  await f.clock.advance(2_000);
  assert.equal(f.peer.answers, 2);
  assert.deepEqual(f.peer.candidates.map((value) => value.usernameFragment), ["a1", "a2"]);
  assert.equal(f.peer.restarts, 0);
  assert.equal(f.createCount, 1);
});

test("End Call handles provisional, outgoing ringing, incoming ringing, and connecting states", async (t) => {
  const f = fixture(t);
  f.update({ status: "initiating", direction: "outgoing", initiationAttemptId: "old" });
  f.controller.endCall();
  assert.equal(f.call.status, "cancelled");
  assert.equal(f.last("call:cancel").data.attemptId, "old");
  f.update({ status: "ringing", direction: "outgoing", callId: "ringing" });
  f.controller.endCall();
  assert.equal(f.last("call:cancel").data.callId, "ringing");
  f.receive("call:incoming", { callId: "in", callerId: "contact", type: "audio" });
  f.controller.endCall();
  assert.equal(f.call.status, "rejected");
  assert.equal(f.last("call:reject").data.callId, "in");
  await f.boot();
  f.controller.endCall();
  assert.equal(f.last("call:end").data.callId, "call");
  assert.equal(f.call.status, "ended");
});

test("cancelled microphone permission never opens a device and late streams are stopped", async (t) => {
  const oldNavigator = Object.getOwnPropertyDescriptor(globalThis, "navigator");
  const prompts = [];
  const requests = [];
  Object.defineProperty(globalThis, "navigator", { configurable: true, value: {
    permissions: { query: () => { const request = deferred(); prompts.push(request); return request.promise; } },
    mediaDevices: { getUserMedia: () => { const request = deferred(); requests.push(request); return request.promise; } },
  } });
  t.after(() => {
    media.cleanup();
    if (oldNavigator) Object.defineProperty(globalThis, "navigator", oldNavigator);
    else delete globalThis.navigator;
  });
  const cancelled = media.initializeLocalStream();
  media.cleanup();
  const denied = media.initializeLocalStream();
  prompts[0].resolve({ state: "granted" });
  prompts[1].resolve({ state: "denied" });
  await assert.rejects(cancelled, /cancelled/);
  await assert.rejects(denied, { name: "NotAllowedError" });
  assert.equal(requests.length, 0);
  const late = media.initializeLocalStream();
  prompts[2].resolve({ state: "granted" });
  await settle();
  media.cleanup();
  let stopped = 0;
  requests[0].resolve({ getTracks: () => [{ stop: () => stopped++ }] });
  await assert.rejects(late, /cancelled/);
  assert.equal(stopped, 1);
  assert.equal(media.getLocalStream(), null);
});

test("stats expose RTP counters and selected-pair aggregates without addresses", async () => {
  const entries = [
    ["audio", { type: "inbound-rtp", kind: "audio", transportId: "transport", packetsReceived: 7, packetsLost: 1, jitter: 0.03, bytesReceived: 800 }],
    ["out", { type: "outbound-rtp", kind: "audio", packetsSent: 9, bytesSent: 1200 }],
    ["transport", { type: "transport", selectedCandidatePairId: "pair" }],
    ["pair", { type: "candidate-pair", localCandidateId: "local", remoteCandidateId: "remote", currentRoundTripTime: 0.05, bytesSent: 1500, bytesReceived: 900 }],
    ["unused-pair", { type: "candidate-pair", nominated: true, localCandidateId: "unused-relay" }],
    ["unused-relay", { candidateType: "relay", protocol: "udp", relayProtocol: "tls" }],
    ["local", { candidateType: "relay", protocol: "udp", relayProtocol: "tcp", address: "private" }],
    ["remote", { candidateType: "srflx", address: "private" }],
  ];
  const stats = await getAudioCallStats({
    getStats: async () => new Map(entries), connectionState: "connected", iceConnectionState: "completed",
  });
  assert.deepEqual(stats, { pairId: "pair", connectionState: "connected", iceConnectionState: "completed",
    localType: "relay", remoteType: "srflx", protocol: "udp", relayProtocol: "tcp", roundTripMs: 50,
    pairSentBytes: 1500, pairReceivedBytes: 900,
    sentPackets: 9, receivedPackets: 7, lostPackets: 1, jitterMs: 30, receivedBytes: 800, sentBytes: 1200 });
});

test("restart attempts exhaust, and a signaling deadline independently releases media", async (t) => {
  const f = fixture(t);
  await f.establish();
  f.peer.change("failed");
  await settle();
  await f.clock.advance(26_000);
  assert.equal(f.peer.restarts, 3);
  assert.equal(f.call.status, "failed");
  assert.equal(f.call.mediaRecoveryFailure, "ICE restart attempts exhausted");
  f.last("call:ice-recovery-exhausted").ack(null, { success: true });
  assert.equal(f.last("call:end"), undefined);
  assert.equal(f.clock.size, 0);

  await f.establish();
  f.drop();
  await f.clock.advance(25_000);
  assert.equal(f.call.recoveryFailure, "signaling_recovery_deadline_expired");
  assert.equal(f.call.mediaConnectionState, "idle");
  assert.equal(credentials.getCredentials(), null);
  await f.clock.advance(25_000);
  f.connect("too-late");
  assert.equal(f.clock.size, 0);
});

test("repeated media sessions close peers, detach audio and stop local and remote tracks", async (t) => {
  const originals = new Map();
  function install(key, value) {
    originals.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
    Object.defineProperty(globalThis, key, { configurable: true, value });
  }
  t.after(() => {
    media.cleanup();
    for (const [key, descriptor] of originals) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else delete globalThis[key];
    }
  });
  const peers = [];
  const players = [];
  const input = [];
  const oldOutputPicker = deferred();
  let pendingOutput;
  const track = (id) => ({ id, kind: "audio", readyState: "live", enabled: true, stops: 0,
    stop() { this.stops++; this.readyState = "ended"; },
  });
  install("navigator", {
    permissions: { query: async () => ({ state: "granted" }) },
    mediaDevices: { selectAudioOutput: () => oldOutputPicker.promise, getUserMedia: async () => {
      const current = track("input");
      input.push(current);
      return { active: true, getTracks: () => [current], getAudioTracks: () => [current] };
    } },
  });
  install("RTCPeerConnection", class {
    constructor() { peers.push(this); this.connectionState = "new"; this.added = []; }
    addTrack(value) { this.added.push(value); }
    close() { this.connectionState = "closed"; }
  });
  install("MediaStream", class {
    constructor() { this.tracks = []; }
    getTracks() { return this.tracks; }
    addTrack(value) { this.tracks.push(value); }
  });
  install("Audio", class {
    constructor() { this.sinkId = ""; players.push(this); }
    async play() {}
    async setSinkId(id) {
      if (id === "unavailable") throw new Error("Device removed");
      this.sinkId = id;
    }
    pause() { this.paused = true; }
  });
  for (let i = 0; i < 8; i++) {
    await media.initializeLocalStream();
    const configuration = { iceServers: [{ urls: "stun:stun.example.com" }], iceTransportPolicy: "all" };
    const peer = media.createPeerConnection(configuration);
    assert.equal(media.createPeerConnection(configuration), peer);
    assert.equal(peer.added.length, 1);
    const remote = track("remote");
    peer.ontrack({ track: remote });
    assert.equal(media.getAudioOutputId(), "");
    if (i === 1) {
      oldOutputPicker.resolve({ deviceId: "stale-output" });
      await pendingOutput;
      assert.equal(media.getAudioOutputId(), "");
    }
    await media.setAudioOutput("earpiece-id");
    assert.equal(media.getAudioOutputId(), "earpiece-id");
    await media.setAudioOutput("speaker-id");
    await assert.rejects(media.setAudioOutput("unavailable"), /Device removed/);
    assert.equal(media.getAudioOutputId(), "speaker-id");
    await media.setAudioOutput("");
    assert.equal(media.getAudioOutputId(), "");
    if (i === 0) pendingOutput = media.setAudioOutput();
    assert.equal(media.getPeerConnection(), peer);
    assert.equal(media.setMuted(true), true);
    assert.equal(input.at(-1).enabled, false);
    media.cleanup();
    media.cleanup();
    assert.equal(peer.connectionState, "closed");
    assert.equal(peer.onicecandidate, null);
    assert.equal(peer.ontrack, null);
    assert.equal(players.at(-1).srcObject, null);
    assert.equal(players.at(-1).paused, true);
    assert.equal(input.at(-1).stops, 1);
    assert.equal(remote.stops, 1);
    assert.equal(media.getPeerConnection(), null);
  }
  assert.equal(peers.length, 8);
  assert.equal(players.length, 8);
});

test("unconfirmed acceptance recovers with the tab token and resumes the receiver media session", async (t) => {
  const f = fixture(t);
  f.receive("call:incoming", { callId: "call", callerId: "contact", type: "audio" });
  const { createAcceptanceCredential } = require("../frontend/src/services/calling/CallRecoveryService.ts");
  const { hashRecoveryToken } = require("../backend/utils/callRecoveryToken.ts");
  const proof = await createAcceptanceCredential();
  assert.equal(proof.recoveryTokenHash, hashRecoveryToken(proof.token));
  f.controller.sendAcceptance("call", proof.token, proof.recoveryTokenHash);
  assert.deepEqual(f.last("call:accept").data, { callId: "call", recoveryTokenHash: proof.recoveryTokenHash });
  await f.clock.advance(2_000);
  assert.deepEqual(f.sent.filter((packet) => packet.event === "call:accept").map((packet) => packet.data),
    Array(2).fill({ callId: "call", recoveryTokenHash: proof.recoveryTokenHash }));
  f.drop();
  assert.equal(f.call.status, "connecting");
  f.connect("receiver-rebound");
  assert.equal(f.last("call:recover").data.recoveryToken, proof.token);
  const acceptedAt = new Date().toISOString();
  f.last("call:recover").ack(null, { ...f.recoveryAck(), participant: "receiver", acceptedAt });
  f.offer(1);
  await settle();
  assert.equal(f.call.acceptedAt, acceptedAt);
  assert.equal(f.last("call:answer").data.generation, 1);
  f.receive("call:ended", { callId: "call" });
  assert.equal(credentials.getCredentials(), null);
  assert.equal(f.clock.size, 0);
});

test("remote expiry uses server-relative time even when the server timestamp is behind", async (t) => {
  const f = fixture(t);
  await f.establish();
  f.receive("call:participant-disconnected", {
    callId: "call", participant: "receiver", disconnectedAt: "2000-01-01T00:00:00Z",
    recoveryDeadline: "2000-01-01T00:00:20Z", remainingMs: 5_000,
  });
  await f.clock.advance(6_999);
  assert.equal(f.call.status, "connected");
  await f.clock.advance(1);
  assert.equal(f.call.recoveryFailure, "remote_recovery_deadline_expired");
});
