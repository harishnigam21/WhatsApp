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

function fixture(t) {
  const clock = fakeClock(t);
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
  const dial = () => {
    a.send("call:initiate", { receiverId: "bob", type: "audio", attemptId: "outgoing" });
    return last("call:initiated").data;
  };
  const accept = () => {
    const started = dial();
    b.send("call:accept", acceptance(started.callId));
    return { ...started, receiverToken };
  };
  return { clock, a, b, other, aTab, stranger, add, last, dial, accept, packets };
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
  ({ callId } = f.dial());
  f.a.send("call:cancel", { attemptId: "wrong" });
  assert.ok(getCallSession(callId));
  f.a.send("call:cancel", { attemptId: "outgoing" });
  assert.equal(getCallSession(callId), undefined);
  ({ callId } = f.dial());
  await f.clock.advance(30_000);
  assert.equal(f.last("call:missed").data.callId, callId);
  assert.equal(getCallSession(callId), undefined);
  assert.equal(getUserActiveCallId("bob"), undefined);
  assert.equal(f.clock.size, 0);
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
