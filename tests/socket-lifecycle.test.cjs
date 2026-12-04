"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");
const Module = require("node:module");
const { sep } = require("node:path");
const { deferred, settle } = require("./support.cjs");
const { userSocketIds } = require("../backend/socket/services/userSocketIds.ts");

test("server installs listeners before reconciliation and fences offline writes across reconnects", async (t) => {
  const messages = [];
  const pending = [];
  const writes = [];
  let onConnection;
  const mounts = new Map();
  const io = {
    engine: { use() {} },
    on(event, listener) { if (event === "connection") onConnection = listener; },
    emit(event, data) { messages.push({ event, data }); },
    to: () => ({ emit() {} }),
  };
  const register = (name) => (_io, socket) => socket.on(name, () => {});
  const bypass = {
    express: () => ({ use(path, route) { mounts.set(path, route); }, get() {} }),
    "node:http": { createServer: () => ({ listen() {} }) },
    http: { createServer: () => ({ listen() {} }) },
    cors: () => () => {},
    "cookie-parser": () => () => {},
    "socket.io": { Server: class { constructor() { return io; } } },
    "./DB/DBConnection": () => {},
    "./envConfig": { envList: {} },
    "./socket/services/socketPolicy": { createSocketPolicy: () => ({ origins: [], permits: () => true }) },
    "./models/User": { findByIdAndUpdate(user, update) {
      const operation = deferred();
      writes.push({ user, update, operation });
      return operation.promise;
    } },
    "./socket/services/onOnlineChangeStatus": { onOnlineChangeStatus() {
      const operation = deferred(); pending.push(operation); return operation.promise;
    } },
    "./socket/services/socketLogs": { socketLogs() {} },
    "./socket/services/verifyUser": { verifyUser() {} },
    "./socket/services/chatPresence": { notifyChatPresence(_io, userId, online, lastSeen) {
      messages.push({ event: online ? "joinedUser" : "getOfflineUser", data: { userId, lastSeen } });
    } },
    "./socket/handlers/sendMessage": { sendMessage: register("sendMessage") },
    "./socket/handlers/seenAll": { seenAll: register("seenAll") },
    "./socket/handlers/markSeen": { markSeen: register("seen") },
    "./socket/handlers/fileUpload": { registerFileUploadHandlers: register("upload") },
    "./socket/services/attachmentUploads": { cleanAttachmentUploads: async () => {} },
    "./socket/services/expireMessages": { expireMessages: async () => {} },
  };
  bypass.express.json = () => () => {};
  for (const route of ["Auth", "Message", "Users", "Chat", "Contact", "Call", "Moderation"]) bypass["./routes/" + route] = () => {};
  bypass["./config/cors"] = {};
  bypass["./middlewares/credentials/credentials"] = () => {};
  const load = Module._load;
  t.mock.method(Module, "_load", function (request, parent, ...rest) {
    if (parent?.filename.endsWith("backend" + sep + "server.ts") &&
      Object.hasOwn(bypass, request)) return bypass[request];
    return load.call(this, request, parent, ...rest);
  });
  t.after(() => userSocketIds.clear());
  require("../backend/server.ts");
  assert.equal(mounts.get("/api/call"), bypass["./routes/Call"]);
  function connect(id) {
    const events = new Map();
    onConnection({ id, data: { userId: "presence-user" }, on: (event, handler) => events.set(event, handler) });
    for (const name of ["sendMessage", "seenAll", "seen", "upload", "call:recover", "disconnect"]) {
      assert.equal(typeof events.get(name), "function", name);
    }
    return () => events.get("disconnect")("transport close");
  }
  const first = connect("first");
  const oldDisconnect = first();
  assert.equal(userSocketIds.has("presence-user"), false);
  assert.ok(writes[0].update.$max.lastSeen instanceof Date);
  const second = connect("second");
  pending[0].reject(new Error("simulated reconciliation failure"));
  writes[0].operation.resolve();
  await oldDisconnect;
  assert.deepEqual([...userSocketIds.get("presence-user")], ["second"]);
  assert.equal(messages.filter(({ event }) => event === "getOfflineUser").length, 0);
  const third = connect("third");
  await second();
  assert.equal(writes.length, 1);
  const last = third();
  writes[1].operation.resolve();
  pending.slice(1).forEach((operation) => operation.resolve());
  await last;
  await settle();
  assert.equal(messages.filter(({ event }) => event === "getOfflineUser").length, 1);
  assert.equal(userSocketIds.size, 0);
});

test("handshake rejects absent and invalid cookies and binds the signed identity", async (t) => {
  const jwt = require("../backend/node_modules/jsonwebtoken");
  const key = "local-test-only-signing-key";
  const oldKey = process.env.ACCESS_TOKEN_KEY;
  process.env.ACCESS_TOKEN_KEY = key;
  t.after(() => {
    if (oldKey === undefined) delete process.env.ACCESS_TOKEN_KEY;
    else process.env.ACCESS_TOKEN_KEY = oldKey;
  });
  const load = Module._load;
  t.mock.method(Module, "_load", function (request, parent, ...rest) {
    if (parent?.filename.endsWith("verifyUser.ts")) {
      if (request === "../../config/redis_connect") return { get: async () => "cached-user" };
      if (request === "../../models/User") return {};
    }
    return load.call(this, request, parent, ...rest);
  });
  const { verifyUser } = require("../backend/socket/services/verifyUser.ts");
  let verify;
  verifyUser({ use: (middleware) => { verify = middleware; } });
  const handshake = async (cookie) => {
    const socket = { handshake: { headers: { cookie } }, data: {} };
    return new Promise((resolve) => verify(socket, (error) => resolve({ socket, error })));
  };
  assert.equal((await handshake("")).error.message, "Unauthorized");
  assert.equal((await handshake("actk=invalid")).error.message, "Unauthorized");
  assert.equal((await handshake("actk=" + jwt.sign({ id: "alice" }, key, { expiresIn: -1 }))).error.message, "Unauthorized");
  const accepted = await handshake("actk=" + jwt.sign({ id: "alice" }, key, { expiresIn: "1m" }));
  assert.equal(accepted.error, undefined);
  assert.equal(accepted.socket.data.userId, "alice");
});
