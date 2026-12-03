"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");
const { deferred, settle } = require("./support.cjs");
const { configureStore } = require("../frontend/node_modules/@reduxjs/toolkit");
const { callAudioMiddleware } = require("../frontend/src/redux/callAudioMiddleware.ts");
const { callAudioService } = require("../frontend/src/services/calling/CallAudioService.ts");
const { default: call, setCall, setMuted, resetCall } = require("../frontend/src/redux/slices/CallSlice.ts");
const { default: user, setLoginStatus, setUser } = require("../frontend/src/redux/slices/UserSlice.ts");

function fixture(t, additionalMiddleware) {
  const previous = Object.fromEntries(["Audio", "window"].map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
  const listeners = new Map();
  const elements = [];
  const responses = [];
  class Audio {
    constructor(src) { this.src = src; this.asset = src.split("/").at(-1); this.currentTime = 2; elements.push(this); }
    async play() { await responses.shift()?.(); this.playing = true; }
    pause() { this.playing = false; }
    removeAttribute() { this.src = ""; }
    load() {}
  }
  Object.defineProperty(globalThis, "Audio", { configurable: true, value: Audio });
  Object.defineProperty(globalThis, "window", { configurable: true, value: {
    addEventListener: (event, listener) => listeners.set(event, listener),
    removeEventListener: (event, listener) => {
      if (listeners.get(event) === listener) listeners.delete(event);
    },
  } });
  t.after(() => {
    callAudioService.stop();
    for (const [key, descriptor] of Object.entries(previous)) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else delete globalThis[key];
    }
  });
  const store = configureStore({
    reducer: { call, user },
    middleware: (get) => get().concat(callAudioMiddleware, ...(additionalMiddleware ? [additionalMiddleware] : [])),
  });
  const dispatch = store.dispatch;
  const update = (state) => dispatch(setCall(state));
  dispatch(setUser({ _id: "alice" }));
  dispatch(setLoginStatus("authenticated"));
  const ring = (direction = "incoming", callId = "call") => update({ callId, status: "ringing", type: "audio", direction });
  return { dispatch, update, ring, elements, responses, listeners, names: () => elements.map(({ asset }) => asset) };
}

test("only confirmed audio ringing starts loops; each exit releases its element", async (t) => {
  const f = fixture(t);
  assert.deepEqual(f.names(), []);
  f.update({ status: "initiating", direction: "outgoing", type: "audio", initiationAttemptId: "draft" });
  assert.deepEqual(f.names(), []);
  f.ring("outgoing");
  f.ring("outgoing");
  f.dispatch({ type: "navigation/openCalls" });
  f.dispatch(setMuted(true));
  await settle();
  assert.deepEqual(f.names(), ["ringback.wav"]);
  assert.equal(f.elements[0].loop, true);
  assert.equal(f.elements[0].playing, true);
  f.update({ status: "connecting" });
  assert.equal(f.elements[0].currentTime, 0);
  assert.equal(f.elements[0].src, "");

  for (const [index, exit] of ["cancelled", "missed", "rejected", "ended"].entries()) {
    f.dispatch(resetCall());
    f.ring("incoming", "incoming-" + index);
    await settle();
    const ringtone = f.elements.at(-1);
    assert.equal(ringtone.asset, "incoming.wav");
    assert.equal(ringtone.loop, true);
    f.update({ status: exit });
    assert.equal(ringtone.playing, false);
    assert.equal(f.elements.at(-1), ringtone, "other ringing devices receive no terminal tone");
  }
  f.dispatch(resetCall());
  f.ring();
  f.update({ isRequestingMedia: true });
  assert.equal(f.elements.at(-1).src, "");
  f.update({ status: "connecting", isRequestingMedia: false });
  assert.equal(f.names().filter((name) => name === "incoming.wav").length, 5);
});

test("connection and terminal tones play once, with no replay on recovery or mute", (t) => {
  const f = fixture(t);
  f.ring("outgoing");
  f.update({ status: "connecting" });
  f.update({ status: "connected", connectedAt: "2026-12-03T12:00:00.000Z" });
  assert.equal(f.elements.at(-1).loop, false);
  f.elements.at(-1).onended();
  f.update({ signalingStatus: "reconnecting", mediaRecoveryStatus: "restarting" });
  f.dispatch(setMuted(true));
  f.update({ status: "connected", signalingStatus: "connected", mediaRecoveryStatus: "idle" });
  f.update({ status: "ended" });
  f.elements.at(-1).onended();
  f.update({ status: "ended" });
  assert.deepEqual(f.names(), ["ringback.wav", "connected.wav", "ended.wav"]);

  for (const [status, tone] of [["busy", "busy.wav"], ["rejected", "busy.wav"], ["failed", "failed.wav"]]) {
    f.dispatch(resetCall());
    f.ring("outgoing", status);
    f.update({ status });
    assert.equal(f.names().at(-1), tone);
    assert.equal(f.elements.at(-2).src, "");
  }
  f.dispatch(resetCall());
  f.update({ status: "initiating", direction: "outgoing", type: "audio", initiationAttemptId: "busy-attempt" });
  f.update({ status: "busy", initiationAttemptId: null });
  assert.equal(f.names().at(-1), "busy.wav");
});

test("autoplay waits for a trusted gesture and discards blocked one-time or expired sounds", async (t) => {
  const f = fixture(t);
  const block = async () => { throw new DOMException("Gesture required", "NotAllowedError"); };
  f.responses.push(block);
  f.ring();
  await settle();
  assert.equal(f.listeners.size, 2);
  f.listeners.get("click")({ isTrusted: false });
  assert.equal(f.elements.length, 1);
  f.listeners.get("keydown")({ isTrusted: true });
  await settle();
  assert.equal(f.elements.at(-1).playing, true);
  assert.equal(f.listeners.size, 0);

  f.responses.push(block);
  f.update({ status: "connecting" });
  f.update({ status: "connected", connectedAt: "2026-12-03T12:00:00.000Z" });
  await settle();
  assert.equal(f.listeners.size, 0);

  f.dispatch(resetCall());
  f.responses.push(block);
  f.ring();
  await settle();
  const obsoleteGesture = f.listeners.get("click");
  f.update({ status: "cancelled" });
  const count = f.elements.length;
  obsoleteGesture({ isTrusted: true });
  assert.equal(f.elements.length, count);
  assert.equal(f.listeners.size, 0);
});

test("late play completion is released without stopping the next call or breaking Redux", async (t) => {
  const f = fixture(t);
  const late = deferred();
  f.responses.push(() => late.promise);
  f.ring();
  const old = f.elements[0];
  f.update({ status: "cancelled" });
  f.ring("outgoing", "replacement");
  await settle();
  late.resolve();
  await settle();
  assert.equal(old.playing, false);
  assert.equal(f.elements[1].playing, true);

  f.responses.push(async () => { throw new Error("Media could not be loaded"); });
  f.update({ status: "failed" });
  await settle();
  assert.equal(f.elements.at(-1).src, "");
  assert.equal(f.listeners.size, 0);
});

test("logout and account switches clear call audio before nested call termination", async (t) => {
  const terminate = ({ dispatch }) => (next) => (action) => {
    if (setUser.match(action) && action.payload._id === "bob" ||
      setLoginStatus.match(action) && action.payload === "unauthenticated") {
      dispatch(setCall({ status: "ended" }));
    }
    return next(action);
  };
  const f = fixture(t, terminate);
  f.ring();
  f.update({ status: "connecting" });
  f.update({ status: "connected", connectedAt: "2026-12-03T12:00:00.000Z" });
  f.dispatch(setUser({ _id: "bob" }));
  assert.deepEqual(f.names(), ["incoming.wav", "connected.wav"]);
  assert.equal(f.elements.at(-1).src, "");
  f.responses.push(async () => { throw new DOMException("Gesture required", "NotAllowedError"); });
  f.ring("incoming", "new");
  await settle();
  assert.equal(f.listeners.size, 2);
  f.dispatch(setLoginStatus("unauthenticated"));
  assert.equal(f.listeners.size, 0);
  assert.deepEqual(f.names(), ["incoming.wav", "connected.wav", "incoming.wav"]);
});
