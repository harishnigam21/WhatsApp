"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");
const { createServer } = require("node:http");
const { once } = require("node:events");
require("./support.cjs");
const { Server } = require("../backend/node_modules/socket.io");
const { io: client } = require("../frontend/node_modules/socket.io-client");
const { registerCallHandlers, handleCallSocketDisconnect } = require("../backend/socket/handlers/call.ts");
const { getCallSession, getUserActiveCallId, removeCallSession } = require("../backend/socket/services/callSessionManager.ts");
const { hashRecoveryToken } = require("../backend/utils/callRecoveryToken.ts");
const { createSocketPolicy } = require("../backend/socket/services/socketPolicy.ts");
const { userSocketIds } = require("../backend/socket/services/userSocketIds.ts");

test("real loopback sockets reconnect, rebind, and deliver acknowledged hang-up", { timeout: 5000 }, async (t) => {
  const persistence = require("../backend/socket/services/callPersistence.ts");
  t.mock.method(persistence, "persistCallRecord", () => {});
  const http = createServer();
  const io = new Server(http);
  const origin = "https://frontend.test";
  const policy = createSocketPolicy({ SOCKET_IO_ALLOWED_ORIGINS: origin });
  io.engine.use((req, _res, next) => next(policy.permits(req) ? undefined : new Error("Origin not allowed")));
  const sockets = [];
  t.after(async () => {
    const callId = getUserActiveCallId("wire-caller");
    if (callId) removeCallSession(callId);
    sockets.forEach((socket) => socket.disconnect());
    await io.close();
    userSocketIds.clear();
  });
  // The separate handshake test covers JWT verification. This fixture injects identities.
  io.use((socket, next) => { socket.data.userId = socket.handshake.auth.fixtureUser; next(); });
  io.on("connection", (socket) => {
    const user = socket.data.userId;
    if (!userSocketIds.has(user)) userSocketIds.set(user, new Set());
    userSocketIds.get(user).add(socket.id);
    registerCallHandlers(io, socket);
    socket.on("disconnect", () => {
      userSocketIds.get(user)?.delete(socket.id);
      handleCallSocketDisconnect(io, socket);
    });
  });
  http.listen(0, "127.0.0.1");
  await once(http, "listening");
  const connect = async (fixtureUser) => {
    const socket = client("http://127.0.0.1:" + http.address().port, {
      auth: { fixtureUser }, extraHeaders: { Origin: origin }, transports: ["websocket"], autoConnect: false, reconnection: false,
    });
    sockets.push(socket);
    const connected = once(socket, "connect", { signal: AbortSignal.timeout(1500) });
    socket.connect();
    await connected;
    return socket;
  };
  const caller = await connect("wire-caller");
  const receiver = await connect("wire-receiver");
  const started = once(caller, "call:initiated");
  const incoming = once(receiver, "call:incoming");
  caller.emit("call:initiate", { receiverId: "wire-receiver", type: "audio", attemptId: "wire" });
  const [{ callId, recoveryToken }] = await started;
  assert.equal((await incoming)[0].callId, callId);
  const accepted = once(receiver, "call:accepted-confirmed");
  receiver.emit("call:accept", { callId, recoveryTokenHash: hashRecoveryToken("cd".repeat(32)) });
  await accepted;
  const disconnected = once(receiver, "call:participant-disconnected");
  caller.io.engine.close();
  await disconnected;
  const replacement = await connect("wire-caller");
  const recovered = await replacement.timeout(1000).emitWithAck("call:recover", { callId, recoveryToken });
  assert.equal(recovered.success, true);
  assert.equal(getCallSession(callId).callerSocketId, replacement.id);
  const ended = once(receiver, "call:ended");
  assert.deepEqual(await replacement.timeout(1000).emitWithAck("call:end", { callId }), { success: true, outcome: "ended" });
  assert.equal((await ended)[0].callId, callId);
  assert.equal(getCallSession(callId), undefined);
});

test("origin policy validates exact authority and requires evidence for originless polling", () => {
  const frontend = "https://frontend.test:8443";
  const policy = createSocketPolicy({
    SOCKET_IO_ALLOWED_ORIGINS: frontend,
    SOCKET_IO_PUBLIC_ORIGIN: frontend,
    SOCKET_IO_MAX_PAYLOAD_BYTES: "1048576",
  });
  const allows = (headers, encrypted = false) => policy.permits({ headers, socket: { encrypted } });
  assert.equal(policy.maxHttpBufferSize, 1048576);
  assert.equal(allows({ origin: frontend, upgrade: "websocket" }), true);
  for (const origin of ["https://frontend.test", "http://frontend.test:8443", "https://other.test:8443",
    frontend + "/path", frontend + ", https://other.test", "null", "not an origin", ["https://frontend.test:8443"]]) {
    assert.equal(allows({ origin }), false);
  }
  assert.equal(allows({ host: "frontend.test:8443" }), false);
  const sameOrigin = { host: "frontend.test:8443", "sec-fetch-site": "same-origin", "x-forwarded-proto": "https" };
  assert.equal(allows(sameOrigin), true);
  assert.equal(allows({ ...sameOrigin, "x-forwarded-proto": "http" }), false);
  assert.equal(allows({ ...sameOrigin, host: "other.test:8443" }), false);
  assert.equal(allows({ ...sameOrigin, upgrade: "websocket" }), false);
  assert.throws(() => createSocketPolicy({ SOCKET_IO_ALLOWED_ORIGINS: "https://*.example.test" }));
  assert.throws(() => createSocketPolicy({ NODE_ENV: "production" }));
});

test("real handshakes enforce origins for polling, direct WebSocket and WebSocket upgrades", { timeout: 6500 }, async (t) => {
  const http = createServer();
  const origin = "https://frontend.test";
  const policy = createSocketPolicy({ SOCKET_IO_ALLOWED_ORIGINS: origin });
  const io = new Server(http, { cors: { origin: policy.origins, credentials: true } });
  io.engine.use((req, _res, next) => next(policy.permits(req) ? undefined : new Error("Origin not allowed")));
  const sockets = [];
  t.after(async () => {
    sockets.forEach((socket) => socket.disconnect());
    await io.close();
  });
  http.listen(0, "127.0.0.1");
  await once(http, "listening");
  const url = "http://127.0.0.1:" + http.address().port;
  const open = (options) => {
    const socket = client(url, { autoConnect: false, reconnection: false, timeout: 1000, ...options });
    sockets.push(socket);
    socket.connect();
    return socket;
  };
  const event = (emitter, name) => once(emitter, name, { signal: AbortSignal.timeout(2000) });
  for (const transport of ["polling", "websocket"]) {
    const trusted = open({ transports: [transport], extraHeaders: { Origin: origin } });
    await event(trusted, "connect");
    trusted.disconnect();
    for (const denied of ["https://untrusted.test", "invalid", undefined]) {
      const rejected = open({ transports: [transport], extraHeaders: denied ? { Origin: denied } : {} });
      await event(rejected, "connect_error");
      assert.equal(rejected.connected, false);
    }
  }

  const upgraded = open({ transports: ["polling", "websocket"], extraHeaders: { Origin: origin } });
  await event(upgraded.io.engine, "upgrade");
  assert.equal(upgraded.io.engine.transport.name, "websocket");
  upgraded.disconnect();

  const badUpgrade = open({
    transports: ["polling", "websocket"],
    transportOptions: {
      polling: { extraHeaders: { Origin: origin } },
      websocket: { extraHeaders: { Origin: "https://untrusted.test" } },
    },
  });
  await Promise.all([event(badUpgrade, "connect"), event(badUpgrade.io.engine, "upgradeError")]);
  assert.equal(badUpgrade.io.engine.transport.name, "polling");
});

test("configured transport ceiling accepts attachment-shaped metadata and drops oversized input", { timeout: 5000 }, async (t) => {
  const http = createServer();
  const origin = "https://frontend.test";
  const policy = createSocketPolicy({
    SOCKET_IO_ALLOWED_ORIGINS: origin, SOCKET_IO_MAX_PAYLOAD_BYTES: "131072",
  });
  const io = new Server(http, { maxHttpBufferSize: policy.maxHttpBufferSize });
  io.engine.use((req, _res, next) => next(policy.permits(req) ? undefined : new Error("Origin not allowed")));
  const sockets = [];
  t.after(async () => {
    sockets.forEach((socket) => socket.disconnect());
    await io.close();
  });
  io.on("connection", (socket) => {
    socket.on("fixture:metadata", (_payload, ack) => ack("received"));
  });
  http.listen(0, "127.0.0.1");
  await once(http, "listening");
  const socket = client("http://127.0.0.1:" + http.address().port, {
    transports: ["websocket"], extraHeaders: { Origin: origin }, autoConnect: false, reconnection: false,
  });
  sockets.push(socket);
  const connected = once(socket, "connect", { signal: AbortSignal.timeout(1500) });
  socket.connect();
  await connected;
  const metadata = { size: 10 * 1024 * 1024, public_id: "fixture/id", url: "https://assets.test/file", name: "test.pdf" };
  assert.equal(await socket.timeout(1000).emitWithAck("fixture:metadata", metadata), "received");
  const dropped = once(socket, "disconnect", { signal: AbortSignal.timeout(1500) });
  socket.emit("fixture:metadata", { ...metadata, message: "x".repeat(131_072) });
  assert.ok((await dropped)[0]);
});
