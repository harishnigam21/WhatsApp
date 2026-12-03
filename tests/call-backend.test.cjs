"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");
const { fakeClock } = require("./support.cjs");
const { hashRecoveryToken } = require("../backend/utils/callRecoveryToken.ts");
const { createCallRateLimiter } = require("../backend/socket/services/callRateLimiter.ts");
const receiverToken = "ab".repeat(32);
const acceptance = (callId, token = receiverToken) => ({ callId, recoveryTokenHash: hashRecoveryToken(token) });
const { registerCallHandlers, handleCallSocketDisconnect } = require("../backend/socket/handlers/call.ts");
const { getCallSession, getUserActiveCallId, removeCallSession } = require("../backend/socket/services/callSessionManager.ts");
const { userSocketIds } = require("../backend/socket/services/userSocketIds.ts");
const persistence = require("../backend/socket/services/callPersistence.ts");

function fixture(t, { mockPersistence = true } = {}) {
  const clock = fakeClock(t);
  const records = [];
  if (mockPersistence) {
    t.mock.method(persistence, "persistCallRecord", (session, status, reason, endedBy) => {
      records.push({
        callId: session.callId, status, reason, endedBy, initiatedAt: session.createdAt,
        answeredAt: session.acceptedAt, connectedAt: session.connectedAt, endedAt: session.endedAt,
      });
    });
  }
  const limit = createCallRateLimiter();
  const packets = [];
  const sockets = new Map();
  const io = { sockets: { sockets }, to: (to) => ({ emit: (event, data) => packets.push({ to, event, data }) }) };
  t.after(() => {
    for (const user of ["alice", "bob"]) {
      const callId = getUserActiveCallId(user);
      if (callId) removeCallSession(callId);
    }
    userSocketIds.clear();
  });
  function add(id, userId) {
    const handlers = new Map();
    const socket = {
      id, connected: true, data: { userId }, emit: io.to(id).emit,
      on: (event, listener) => handlers.set(event, listener),
      send(event, data) {
        let result;
        handlers.get(event)(data, (response) => { result = response; });
        return result;
      },
      drop() {
        socket.connected = false;
        sockets.delete(id);
        userSocketIds.get(userId)?.delete(id);
        handleCallSocketDisconnect(io, socket);
      },
    };
    sockets.set(id, socket);
    if (!userSocketIds.has(userId)) userSocketIds.set(userId, new Set());
    userSocketIds.get(userId).add(id);
    registerCallHandlers(io, socket, limit);
    return socket;
  }
  const a = add("a", "alice");
  const b = add("b", "bob");
  const other = add("b-tab", "bob");
  const aTab = add("a-tab", "alice");
  const stranger = add("outside", "eve");
  const last = (event) => packets.filter((p) => p.event === event).at(-1);
  const dial = (attemptId = crypto.randomUUID()) => {
    a.send("call:initiate", { receiverId: "bob", type: "audio", attemptId });
    return last("call:initiated").data;
  };
  const accept = () => {
    const started = dial();
    b.send("call:accept", acceptance(started.callId));
    return { ...started, receiverToken };
  };
  return { clock, a, b, other, aTab, stranger, add, last, dial, accept, packets, records };
}

test("ringing, competing outgoing calls, authorization, and a single accepting device", (t) => {
  const f = fixture(t);
  f.a.send("call:initiate", { receiverId: "alice", type: "audio", attemptId: "self" });
  assert.equal(f.last("call:failed").data.reason, "invalid_receiver");
  const { callId } = f.dial();
  assert.deepEqual(f.last("call:incoming").to, ["b", "b-tab"]);
  f.b.send("call:initiate", { receiverId: "alice", type: "audio", attemptId: "reverse" });
  assert.equal(f.last("call:failed").data.reason, "busy");
  for (const event of ["call:accept", "call:reject"]) {
    f.stranger.send(event, acceptance(callId));
    assert.equal(f.last("call:failed").data.reason, "unauthorized");
  }
  f.aTab.send("call:cancel", { callId });
  assert.equal(getCallSession(callId).status, "ringing");
  const lateDevice = f.add("late-tab", "bob");
  lateDevice.send("call:accept", acceptance(callId));
  assert.equal(f.last("call:failed").data.reason, "invalid_device");
  f.b.send("call:accept", acceptance(callId));
  f.other.send("call:accept", acceptance(callId));
  assert.equal(f.packets.filter((p) => p.event === "call:accepted-confirmed").length, 1);
  assert.equal(f.last("call:answered-elsewhere").to, "b-tab");
  assert.equal(f.other.send("call:end", { callId }).reason, "unauthorized");
  assert.equal(f.a.send("call:end", { callId }).outcome, "ended");
  assert.equal(f.b.send("call:end", { callId }).outcome, "already_ended");
  assert.equal(f.packets.filter((p) => p.event === "call:ended").length, 1);
  assert.equal(f.clock.size, 0);
  assert.equal(getUserActiveCallId("alice"), undefined);
  assert.equal(getUserActiveCallId("bob"), undefined);
});

test("ringing reject, attempt-scoped cancel, and missed-call expiry release busy entries", async (t) => {
  const f = fixture(t);
  let { callId } = f.dial();
  f.b.send("call:reject", { callId });
  assert.equal(getCallSession(callId), undefined);
  ({ callId } = f.dial("cancel-test-attempt"));
  f.a.send("call:cancel", { attemptId: "wrong" });
  assert.ok(getCallSession(callId));
  f.a.send("call:cancel", { attemptId: "cancel-test-attempt" });
  assert.equal(getCallSession(callId), undefined);
  ({ callId } = f.dial());
  await f.clock.advance(30_000);
  assert.equal(f.last("call:missed").data.callId, callId);
  assert.equal(getCallSession(callId), undefined);
  assert.equal(getUserActiveCallId("bob"), undefined);
  assert.equal(f.clock.size, 0);
});

test("history integrates lifecycle transitions and accepts media reports only from current bound participants", async (t) => {
  const f = fixture(t);
  const attempt = crypto.randomUUID();
  const { callId } = f.dial(attempt);
  const sendReport = (socket, generation) =>
    socket.send("call:media-connected", { callId, generation, connectedAt: "untrusted" });
  f.a.send("call:initiate", { receiverId: "bob", type: "audio", attemptId: attempt });
  assert.deepEqual(f.records.map((item) => item.status), ["ringing"]);
  await f.clock.advance(1_000);
  f.b.send("call:accept", acceptance(callId));
  const answeredAt = getCallSession(callId).acceptedAt;
  await f.clock.advance(1_000);
  f.b.send("call:accept", acceptance(callId));
  assert.equal(getCallSession(callId).acceptedAt, answeredAt);

  const offer = (socket, generation) => socket.send("call:offer", {
    callId, generation, offer: { type: "offer", sdp: "v=0" },
  });
  const answer = (generation) => f.b.send("call:answer", {
    callId, generation, answer: { type: "answer", sdp: "v=0" },
  });
  assert.equal(sendReport(f.other, 1).reason, "unauthorized");
  assert.equal(sendReport(f.a, 1).reason, "stale_generation");
  assert.ok(offer(f.a, 1).success);
  assert.equal(sendReport(f.a, 1).reason, "invalid_payload");
  assert.ok(answer(1).success);
  assert.ok(sendReport(f.a, 1).success);
  assert.ok(sendReport(f.a, 1).success);
  assert.equal(getCallSession(callId).connectedAt, undefined);

  // Reports made by a replaced socket cannot complete the pair.
  f.a.drop();
  const replacement = f.add("replacement", "alice");
  const recovered = replacement.send("call:recover", { callId, recoveryToken: f.last("call:initiated").data.recoveryToken });
  assert.ok(recovered.success);
  assert.ok(sendReport(f.b, 1).success);
  assert.equal(getCallSession(callId).connectedAt, undefined);
  await f.clock.advance(2_000);
  assert.ok(sendReport(replacement, 1).success);
  const connectedAt = getCallSession(callId).connectedAt;
  assert.equal(connectedAt.getTime(), Date.now());

  // The server sees both an ICE recovery and a TURN renewal as new SDP generations.
  for (const generation of [2, 3]) {
    await f.clock.advance(1_000);
    assert.ok(offer(replacement, generation).success);
    assert.ok(answer(generation).success);
    assert.ok(sendReport(replacement, generation).success);
    assert.ok(sendReport(f.b, generation).success);
    assert.equal(getCallSession(callId).connectedAt, connectedAt);
  }
  assert.equal(replacement.send("call:end", { callId, endReason: "untrusted" }).outcome, "ended");
  assert.equal(f.b.send("call:end", { callId }).outcome, "already_ended");
  assert.equal(sendReport(f.b, 3).reason, "unauthorized");
  assert.deepEqual(f.records.map((item) => item.status), ["ringing", "accepted", "connected", "completed"]);
  assert.equal(f.records.at(-1).reason, "hangup");
  assert.equal(f.records.at(-1).endedBy, "alice");

  replacement.send("call:initiate", { receiverId: "bob", type: "audio", attemptId: attempt });
  assert.equal(f.last("call:failed").data.reason, "duplicate_attempt");
  assert.equal(f.records.length, 4);
});

test("history records rejection, cancellation, ringing loss, timeout and media failure reasons", async (t) => {
  const f = fixture(t);
  const outcomes = () => f.records.filter(({ endedAt }) => endedAt).map(({ status, reason }) => [status, reason]);
  let { callId } = f.dial();
  f.b.send("call:reject", { callId });
  ({ callId } = f.dial());
  f.a.send("call:cancel", { callId });
  ({ callId } = f.accept());
  f.a.send("call:cancel", { callId });
  f.dial();
  await f.clock.advance(30_000);
  ({ callId } = f.accept());
  assert.equal(f.other.send("call:media-failed", { callId, generation: 0 }).reason, "unauthorized");
  assert.deepEqual(f.b.send("call:ice-recovery-exhausted", { callId, generation: 1 }), {
    success: false, reason: "stale_generation", generation: 0,
  });
  assert.ok(f.b.send("call:media-failed", { callId, generation: 0, endReason: "untrusted" }).success);
  ({ callId } = f.accept());
  assert.ok(f.a.send("call:offer", { callId, generation: 2, offer: { type: "offer", sdp: "v=0" } }).success);
  assert.ok(f.b.send("call:ice-recovery-exhausted", { callId, generation: 2 }).success);
  f.accept();
  f.a.drop();
  assert.equal(outcomes().length, 6);
  await f.clock.advance(20_000);
  assert.equal(outcomes().length, 7);
  assert.deepEqual(outcomes(), [
    ["rejected", "rejected"], ["cancelled", "caller_cancelled"], ["cancelled", "caller_cancelled"],
    ["missed", "ringing_timeout"], ["failed", "media_failed"], ["failed", "ice_recovery_exhausted"],
    ["failed", "participant_disconnected"],
  ]);
});

test("history finalizes a ringing call when the caller or last receiver device disconnects", (t) => {
  const f = fixture(t);
  f.dial();
  f.a.drop();
  assert.equal(f.records.at(-1).reason, "caller_disconnected");
  const caller = f.add("new-caller", "alice");
  caller.send("call:initiate", { receiverId: "bob", type: "audio" });
  f.b.drop();
  assert.equal(f.records.at(-1).status, "ringing");
  f.other.drop();
  assert.equal(f.records.at(-1).status, "missed");
  assert.equal(f.records.at(-1).reason, "receiver_disconnected");
});

test("a replacement binding can deliver terminal media failure with its recovery token", (t) => {
  const f = fixture(t);
  const { callId, recoveryToken } = f.accept();
  const request = { callId, generation: 0, recoveryToken };
  assert.equal(f.aTab.send("call:media-failed", request).reason, "participant_still_connected");
  f.a.drop();
  assert.equal(f.records.at(-1).status, "accepted");
  assert.equal(f.stranger.send("call:media-failed", request).reason, "unauthorized");
  assert.equal(f.aTab.send("call:media-failed", { callId, generation: 0 }).reason, "unauthorized");
  assert.equal(f.aTab.send("call:media-failed", request).outcome, "ended");
  assert.equal(f.aTab.send("call:media-failed", request).outcome, "already_ended");
  assert.equal(f.b.send("call:end", { callId }).outcome, "already_ended");
  assert.deepEqual(f.records.map(({ status, reason }) => [status, reason]), [
    ["ringing", undefined], ["accepted", undefined], ["failed", "media_failed"],
  ]);
});

test("calling still signals successfully when history storage is disconnected", (t) => {
  const f = fixture(t, { mockPersistence: false });
  const log = t.mock.method(console, "error", () => {});
  const { callId } = f.accept();
  assert.equal(f.last("call:accepted").data.callId, callId);
  assert.equal(f.a.send("call:end", { callId }).outcome, "ended");
  assert.equal(f.last("call:ended").data.callId, callId);
  assert.deepEqual(log.mock.calls.map(({ arguments: args }) => args), [
    ["Call history write failed", { callId, status: "ringing" }],
    ["Call history write failed", { callId, status: "accepted" }],
    ["Call history write failed", { callId, status: "completed" }],
  ]);
});

test("both participants recover independently, with token, deadline, and socket fencing", async (t) => {
  const f = fixture(t);
  const { callId, recoveryToken, receiverToken } = f.accept();
  const recover = (socket, token) => socket.send("call:recover", { callId, recoveryToken: token });
  assert.equal(recover(f.stranger, recoveryToken).reason, "unauthorized");
  assert.equal(recover(f.aTab, receiverToken).reason, "invalid_recovery_token");
  assert.equal(recover(f.aTab, recoveryToken).reason, "participant_still_connected");
  f.a.drop();
  await f.clock.advance(5_000);
  f.b.drop();
  const a2 = f.add("a2", "alice");
  const b2 = f.add("b2", "bob");
  const result = recover(a2, recoveryToken);
  assert.equal(result.otherParticipant.status, "disconnected");
  assert.equal(Date.parse(result.otherParticipant.recoveryDeadline) - Date.parse(result.otherParticipant.disconnectedAt), 20_000);
  assert.deepEqual(recover(a2, recoveryToken), result);
  assert.equal(f.clock.size, 1);
  await f.clock.advance(15_000);
  assert.ok(getCallSession(callId));
  assert.equal(recover(b2, receiverToken).otherParticipant.status, "connected");
  assert.equal(f.clock.size, 0);
  assert.equal(f.aTab.send("call:end", { callId, recoveryToken }).reason, "participant_still_connected");
  assert.equal(b2.send("call:end", { callId }).outcome, "ended");
});

test("offline hang-up requires the participant token and cancels both grace timers", async (t) => {
  const f = fixture(t);
  const { callId, recoveryToken, receiverToken } = f.accept();
  f.a.drop();
  f.b.drop();
  assert.equal(f.aTab.send("call:end", { callId, recoveryToken: receiverToken }).reason, "unauthorized");
  assert.equal(f.aTab.send("call:end", { callId, recoveryToken }).outcome, "ended");
  assert.equal(f.other.send("call:end", { callId, recoveryToken: receiverToken }).outcome, "already_ended");
  assert.equal(f.clock.size, 0);
  const fresh = f.add("a3", "alice");
  await f.clock.advance(30_000);
  assert.equal(getUserActiveCallId(fresh.data.userId), undefined);
});

test("the earlier grace deadline removes a call and makes recovery definitive", async (t) => {
  const f = fixture(t);
  const { callId, recoveryToken } = f.accept();
  f.a.drop();
  await f.clock.advance(5_000);
  f.b.drop();
  await f.clock.advance(15_000);
  assert.equal(f.last("call:ended").data.reason, "participant_disconnected");
  assert.equal(f.aTab.send("call:recover", { callId, recoveryToken }).reason, "call_not_found");
  assert.equal(getUserActiveCallId("bob"), undefined);
  assert.equal(f.clock.size, 0);
});

test("media generations, conflicting SDP, ICE de-duplication, availability, and replay storage", (t) => {
  const f = fixture(t);
  const { callId, receiverToken } = f.accept();
  const offer = (generation, sdp = "offer") => ({ callId, generation, offer: { type: "offer", sdp } });
  const ice = (generation) => ({ callId, generation, candidate: { candidate: "candidate", sdpMid: "0" } });
  assert.equal(f.b.send("call:offer", offer(1)).reason, "unauthorized");
  assert.equal(f.other.send("call:request-media-recovery", { callId, generation: 0, requestId: 1 }).reason, "unauthorized");
  assert.equal(f.a.send("call:offer", offer(1, "x".repeat(65_537))).reason, "invalid_payload");
  assert.equal(f.a.send("call:offer", offer(1)).success, true);
  assert.equal(f.a.send("call:offer", offer(1, "different")).reason, "generation_conflict");
  assert.equal(f.a.send("call:ice-candidate", ice(1)).success, true);
  assert.equal(f.a.send("call:ice-candidate", ice(1)).success, true);
  assert.equal(f.packets.filter((p) => p.event === "call:ice-candidate").length, 1);
  f.b.drop();
  assert.equal(f.a.send("call:offer", offer(2)).reason, "signaling_unavailable");
  const b2 = f.add("b2", "bob");
  assert.equal(b2.send("call:recover", { callId, recoveryToken: receiverToken }).success, true);
  assert.equal(b2.send("call:sync-media", { callId, generation: 0 }).success, true);
  assert.equal(f.last("call:offer").to, "b2");
  assert.equal(f.last("call:ice-candidate").to, "b2");
  assert.equal(f.a.send("call:offer", offer(2)).success, true);
  assert.equal(f.a.send("call:ice-candidate", ice(1)).reason, "stale_generation");
  assert.equal(b2.send("call:answer", { callId, generation: 1, answer: { type: "answer", sdp: "answer" } }).reason, "stale_generation");
  const session = getCallSession(callId);
  assert.equal(session.mediaNegotiation.candidates.caller.size, 0);
  for (let i = 0; i < 128; i++) {
    const payload = ice(2);
    payload.candidate.candidate = "candidate-" + i;
    assert.equal(f.a.send("call:ice-candidate", payload).success, true);
  }
  assert.equal(f.a.send("call:ice-candidate", ice(2)).reason, "candidate_limit");
  assert.equal(session.mediaNegotiation.candidates.caller.size, 128);
  assert.equal(b2.send("call:end", { callId }).success, true);
  assert.equal(session.mediaNegotiation, undefined);
});

test("lost acceptance confirms idempotently only to the winning tab and permits its later recovery", (t) => {
  const f = fixture(t);
  const { callId } = f.dial();
  assert.equal(f.b.send("call:accept", { callId }), undefined);
  assert.equal(getCallSession(callId).status, "ringing");
  f.b.send("call:accept", acceptance(callId));
  const first = f.last("call:accepted-confirmed").data;
  assert.equal("recoveryToken" in first, false);
  assert.equal("recoveryTokenHash" in first, false);
  f.b.send("call:accept", acceptance(callId));
  assert.deepEqual(f.last("call:accepted-confirmed").data, first);
  assert.equal(f.packets.filter((p) => p.event === "call:accepted").length, 1);
  f.b.send("call:accept", acceptance(callId, "cd".repeat(32)));
  f.other.send("call:accept", acceptance(callId, "cd".repeat(32)));
  assert.equal(f.packets.filter((p) => p.event === "call:accepted-confirmed").length, 2);
  f.b.drop();
  assert.equal(f.b.send("call:recover", { callId, recoveryToken: receiverToken }).reason, "unauthorized");
  assert.equal(f.other.send("call:recover", { callId, recoveryToken: "cd".repeat(32) }).reason, "invalid_recovery_token");
  const rebound = f.add("accepting-tab-new-socket", "bob");
  const result = rebound.send("call:recover", { callId, recoveryToken: receiverToken });
  assert.equal(result.success, true);
  assert.equal(result.acceptedAt, first.acceptedAt.toISOString());
  assert.equal(rebound.send("call:end", { callId }).success, true);
  rebound.send("call:accept", acceptance(callId));
  assert.equal(f.last("call:failed").data.reason, "call_not_found");
  assert.equal(f.clock.size, 0);
});

test("per-user limits survive new socket IDs and keep ICE and terminal actions independent", async (t) => {
  const f = fixture(t);
  const { callId, recoveryToken } = f.accept();
  for (let i = 0; i < 8; i++) {
    assert.equal(f.a.send("call:sync-media", { callId, generation: 0 }).success, true);
  }
  assert.equal(f.aTab.send("call:sync-media", { callId, generation: 0 }).reason, "rate_limited");
  assert.equal(f.a.send("call:offer", { callId, generation: 1, offer: { type: "offer", sdp: "offer" } }).success, true);
  const candidate = { callId, generation: 1, candidate: { candidate: "candidate" } };
  for (let i = 0; i < 400; i++) assert.equal(f.a.send("call:ice-candidate", candidate).success, true);
  assert.equal(f.a.send("call:ice-candidate", candidate).reason, "rate_limited");
  for (let i = 0; i < 24; i++) {
    assert.equal(f.a.send("call:recover", { callId, recoveryToken }).success, true);
  }
  const replacement = f.add("new-caller-socket", "alice");
  assert.equal(replacement.send("call:recover", { callId, recoveryToken }).reason, "rate_limited");
  await f.clock.advance(10_000);
  assert.equal(f.a.send("call:sync-media", { callId, generation: 1 }).success, true);
  assert.equal(f.a.send("call:ice-candidate", candidate).success, true);
  assert.equal(f.a.send("call:end", { callId }).success, true);
});

test("the bounded limiter frees expired buckets for other users", () => {
  let time = 0;
  const check = createCallRateLimiter(() => time, 1);
  assert.equal(check("alice", "initiate"), true);
  assert.equal(check("bob", "initiate"), false);
  time = 30_000;
  assert.equal(check("bob", "initiate"), true);
});
