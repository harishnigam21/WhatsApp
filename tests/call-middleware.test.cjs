"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const Module = require("node:module");
const { deferred, fakeClock, settle } = require("./support.cjs");
const { configureStore } = require("../frontend/node_modules/@reduxjs/toolkit");

test("same-contact redial waits for old hang-up and logout releases the new microphone", async (t) => {
  const clock = fakeClock(t);
  const routes = new Map();
  const sent = [];
  const emit = (event, data, ack) => sent.push({ event, data, ack });
  const socket = {
    id: "binding", connected: true, active: true, emit, timeout: () => ({ emit }),
    on(event, listener) {
      const list = routes.get(event) ?? [];
      list.push(listener);
      routes.set(event, list);
    },
    disconnect() { this.connected = false; },
    connect() { this.connected = true; },
  };
  socket.volatile = socket;
  const load = Module._load;
  t.mock.method(Module, "_load", function (request, parent, ...rest) {
    if (request === "socket.io-client" && parent?.filename.endsWith("socketMiddleware.ts")) {
      return { io: () => socket };
    }
    return load.call(this, request, parent, ...rest);
  });
  const { socketMiddleware } = require("../frontend/src/redux/socketMiddleware.ts");
  const actions = require("../frontend/src/redux/callActions.ts");
  const { setCall, default: call } = require("../frontend/src/redux/slices/CallSlice.ts");
  const { setLoginStatus, setUser, default: user } = require("../frontend/src/redux/slices/UserSlice.ts");
  const { callRecoveryService } = require("../frontend/src/services/calling/CallRecoveryService.ts");
  const { webRTCService } = require("../frontend/src/services/webrtc/WebRTCService.ts");
  const { iceConfigurationService, isIceAuthenticationError } =
    require("../frontend/src/services/webrtc/IceConfigurationService.ts");

  const originalNavigator = Object.getOwnPropertyDescriptor(globalThis, "navigator");
  const prompts = [];
  const requests = [];
  Object.defineProperty(globalThis, "navigator", { configurable: true, value: {
    permissions: { query() { const p = deferred(); prompts.push(p); return p.promise; } },
    mediaDevices: { getUserMedia() { const p = deferred(); requests.push(p); return p.promise; } },
  } });
  t.after(() => {
    webRTCService.cleanup();
    callRecoveryService.clearCredentials();
    if (originalNavigator) Object.defineProperty(globalThis, "navigator", originalNavigator);
    else delete globalThis.navigator;
  });

  const store = configureStore({ reducer: { call, user }, middleware: (get) => get().concat(socketMiddleware) });
  const state = () => store.getState().call;
  const dial = () => store.dispatch(actions.initiateCall({ receiverId: "contact", type: "audio" }));
  store.dispatch(setLoginStatus("authenticated"));
  store.dispatch({ type: "socket/connect", payload: "alice" });
  dial();
  const first = state().initiationAttemptId;
  store.dispatch(actions.cancelCall());
  dial();
  assert.notEqual(state().initiationAttemptId, first);
  prompts[0].resolve({ state: "granted" });
  await settle();
  assert.equal(requests.length, 0);
  store.dispatch(actions.cancelCall());
  prompts[1].resolve({ state: "granted" });
  await settle();

  store.dispatch(setCall({ callId: "previous", status: "connected", signalingStatus: "connected" }));
  callRecoveryService.setCredentials("previous", "fixture");
  store.dispatch(actions.endCall());
  const ended = sent.find(({ event }) => event === "call:end");
  dial();
  prompts[2].resolve({ state: "granted" });
  await settle();
  let stopped = 0;
  requests[0].resolve({ getTracks: () => [{ stop: () => stopped++ }] });
  await settle();
  assert.equal(sent.some(({ event }) => event === "call:initiate"), false);
  ended.ack(null, { success: true, outcome: "ended" });
  await clock.advance(100);
  const request = sent.find(({ event }) => event === "call:initiate");
  assert.equal(request.data.attemptId, state().initiationAttemptId);
  routes.get("call:initiated")[0]({ callId: "new", attemptId: request.data.attemptId, receiverId: "contact", type: "audio", recoveryToken: "fixture" });
  store.dispatch(setCall({ status: "connected", connectedAt: new Date().toISOString() }));
  const response = deferred();
  let signal;
  const fetch = t.mock.method(global, "fetch", (_path, options) => {
    signal = options.signal;
    return response.promise;
  });
  const pendingIce = assert.rejects(iceConfigurationService.get(), /abort|cancel/i);
  store.dispatch(setLoginStatus("unauthenticated"));
  assert.equal(signal.aborted, true);
  response.resolve(Response.json({
    success: true, iceServers: [{ urls: ["stun:stun.example.com"] }], expiresAt: null,
  }));
  await pendingIce;
  await assert.rejects(iceConfigurationService.get(), isIceAuthenticationError);
  assert.equal(state().status, "ended");
  assert.equal(callRecoveryService.getCredentials(), null);
  assert.equal(stopped, 1);
  assert.equal(clock.size, 0);

  fetch.mock.mockImplementation(async () => Response.json({
    success: true, iceServers: [{ urls: ["stun:stun.example.com"] }], expiresAt: null,
  }));
  store.dispatch(setUser({ _id: "alice" }));
  store.dispatch(setLoginStatus("authenticated"));
  store.dispatch({ type: "socket/connect", payload: "alice" });
  assert.equal((await iceConfigurationService.get()).source, "stun");
  store.dispatch(setUser({ _id: "bob" }));
  await assert.rejects(iceConfigurationService.get(), isIceAuthenticationError);
  store.dispatch({ type: "socket/connect", payload: "bob" });
  assert.equal((await iceConfigurationService.get()).source, "stun");
  assert.equal(fetch.mock.callCount(), 3);
  store.dispatch({ type: "socket/disconnect" });
});
