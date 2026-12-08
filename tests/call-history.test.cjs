"use strict";

const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { once } = require("node:events");
const { sep } = require("node:path");
const Module = require("node:module");
const { test } = require("node:test");
const { deferred, settle } = require("./support.cjs");
const express = require("../backend/node_modules/express");
const cookieParser = require("../backend/node_modules/cookie-parser");
const jwt = require("../backend/node_modules/jsonwebtoken");
const { Types } = require("../backend/node_modules/mongoose");
const CallRecord = require("../backend/models/CallRecord.ts").default;
const User = require("../backend/models/User.ts").default;
const { registerCallHistoryNotifications } = require("../backend/socket/services/callHistoryNotifications.ts");
const { userSocketIds } = require("../backend/socket/services/userSocketIds.ts");

const alice = new Types.ObjectId("507f1f77bcf86cd799439011");
const bob = new Types.ObjectId("507f1f77bcf86cd799439012");
const unrelated = new Types.ObjectId("507f1f77bcf86cd799439013");
const missing = new Types.ObjectId("507f1f77bcf86cd799439014");
const initiatedAt = new Date("2026-12-03T10:00:00.000Z");
const equal = (left, right) => String(left) === String(right);

function matches(row, filter) {
  return Object.entries(filter).every(([field, value]) => {
    if (field === "$or") return value.some((part) => matches(row, part));
    if (field === "$and") return value.every((part) => matches(row, part));
    const actual = row[field];
    if (value?.$ne) return !(Array.isArray(actual) ? actual : [actual]).some((entry) => equal(entry, value.$ne));
    if (value?.$in) return value.$in.some((entry) => equal(actual, entry));
    if (value?.$lt) return actual instanceof Date ? actual < value.$lt : String(actual) < String(value.$lt);
    if (value?.$exists === false) return actual === undefined;
    return equal(actual, value);
  });
}

function fixture(t) {
  const rows = [];
  const emitted = [];
  const queryLimits = [];
  const profiles = [alice, bob, unrelated].map((_id, index) => ({
    _id, name: ["Alice", "Bob", "Unrelated"][index], pic: index ? null : "/alice.png",
    phone: "private-phone", email: "private-email", refreshToken: "private-token",
  }));
  const add = (overrides = {}) => {
    const row = {
      _id: new Types.ObjectId((rows.length + 1).toString(16).padStart(24, "0")),
      callId: randomUUID(), callerId: alice, receiverId: bob,
      status: "completed", type: "audio", initiatedAt, answeredAt: initiatedAt,
      connectedAt: initiatedAt, endedAt: new Date(initiatedAt.getTime() + 3000),
      durationSeconds: 3, endReason: "hangup", endedBy: alice, deletedFor: [],
      ...overrides,
    };
    rows.push(row);
    return row;
  };
  const query = (get) => ({
    select() { return this; },
    sort(order) {
      assert.deepEqual(order, { initiatedAt: -1, _id: -1 });
      this.sorted = true;
      return this;
    },
    limit(value) { this.max = value; queryLimits.push(value); return this; },
    async lean() {
      const result = get();
      if (!this.sorted) return result;
      return result.sort((a, b) =>
        b.initiatedAt - a.initiatedAt || String(b._id).localeCompare(String(a._id))).slice(0, this.max);
    },
  });
  t.mock.method(CallRecord, "find", (filter) => query(() => rows.filter((row) => matches(row, filter))));
  t.mock.method(CallRecord, "findOne", (filter) => query(() => rows.find((row) => matches(row, filter)) ?? null));
  t.mock.method(CallRecord, "exists", async (filter) => rows.find((row) => matches(row, filter)));
  const profileLookup = t.mock.method(User, "find", (filter) => query(() => profiles.filter((row) => matches(row, filter))));
  let beforeUpdate = async () => {};
  t.mock.method(CallRecord, "updateOne", async (filter, update, options) => {
    await beforeUpdate();
    const row = rows.find((record) => matches(record, filter));
    if (row) {
      if (update.$addToSet) row.deletedFor.push(update.$addToSet.deletedFor);
      else Object.assign(row, update.$set);
      return { acknowledged: true, modifiedCount: 1, upsertedCount: 0 };
    }
    if (options?.upsert) {
      if (rows.some(({ callId }) => callId === filter.callId)) {
        throw Object.assign(new Error("Duplicate"), { code: 11000, keyPattern: { callId: 1 } });
      }
      add({ ...update.$setOnInsert, ...update.$set });
      return { acknowledged: true, modifiedCount: 0, upsertedCount: 1 };
    }
    return { acknowledged: true, modifiedCount: 0, upsertedCount: 0 };
  });
  for (const [user, devices] of [[alice, ["a1", "a2"]], [bob, ["b1", "b2"]], [unrelated, ["unrelated"]]]) {
    userSocketIds.set(String(user), new Set(devices));
  }
  registerCallHistoryNotifications({
    to: (devices) => ({ emit: (event, data) => emitted.push({ devices, event, data }) }),
  });
  t.after(() => userSocketIds.clear());
  return { add, emitted, queryLimits, profileLookup, setBeforeUpdate: (fn) => { beforeUpdate = fn; } };
}

test("call history HTTP authenticates, scopes, filters, paginates and soft-deletes", async (t) => {
  const f = fixture(t);
  const previousKey = process.env.ACCESS_TOKEN_KEY;
  process.env.ACCESS_TOKEN_KEY = "history-test-jwt-key";
  t.after(() => {
    if (previousKey === undefined) delete process.env.ACCESS_TOKEN_KEY;
    else process.env.ACCESS_TOKEN_KEY = previousKey;
  });
  const realLoad = Module._load;
  const { userInfoCacheKey } = require("../backend/utils/userInfoCacheKey.ts");
  t.mock.method(Module, "_load", function (name, parent, ...args) {
    if (parent?.filename.endsWith("jwtVerifier.ts") && name === "../../config/redis_connect") {
      return { get: async (key) => JSON.stringify({ _id: key.slice(userInfoCacheKey("").length) }) };
    }
    if (parent?.filename.endsWith("routes" + sep + "Call.ts") && name === "../envConfig") {
      return { turnConfig: { status: "disabled" } };
    }
    return realLoad.call(this, name, parent, ...args);
  });
  const app = express();
  app.use(cookieParser());
  app.use("/api/call", require("../backend/routes/Call.ts").default);
  const server = app.listen(0, "127.0.0.1");
  t.after(() => new Promise((resolve) => server.close(resolve)));
  await once(server, "listening");
  const token = (user, key = process.env.ACCESS_TOKEN_KEY, expiresIn = "1h") =>
    jwt.sign({ id: String(user) }, key, { expiresIn });
  const request = async (suffix = "", options = {}) => {
    const { user = alice, signed = user && token(user), method = "GET" } = options;
    const response = await fetch(`http://127.0.0.1:${server.address().port}/api/call/history${suffix}`, {
      method, headers: signed ? { cookie: `actk=${signed}` } : {},
    });
    assert.equal(response.headers.get("cache-control"), "no-store");
    return { code: response.status, ...(await response.json()) };
  };
  assert.equal((await request("", { user: null })).code, 401);
  assert.equal((await request("", { signed: token(alice, "wrong-key") })).code, 403);
  assert.equal((await request("", { signed: token(alice, undefined, -1) })).code, 401);

  const outgoing = f.add();
  const incoming = f.add({ callerId: bob, receiverId: alice, type: "video", status: "missed" });
  const absentProfile = f.add({ receiverId: missing });
  const active = f.add({ status: "connected" });
  const hidden = f.add({ deletedFor: [alice] });
  const privateCall = f.add({ callerId: unrelated, receiverId: bob });
  const visible = await request("?limit=20");
  assert.equal(visible.code, 200);
  assert.equal(f.queryLimits.at(-1), 21);
  assert.equal(f.profileLookup.mock.callCount(), 1);
  assert.deepEqual(visible.data.map(({ callId, direction }) => [callId, direction]), [
    [absentProfile.callId, "outgoing"], [incoming.callId, "incoming"], [outgoing.callId, "outgoing"],
  ]);
  assert.deepEqual(visible.data[0].otherParticipant, { _id: String(missing), name: null, pic: null });
  assert.deepEqual(visible.data[2].otherParticipant, { _id: String(bob), name: "Bob", pic: null });
  assert.doesNotMatch(JSON.stringify(visible), /private-phone|private-email|private-token|deletedFor/);
  assert.equal((await request("?direction=incoming&status=missed&type=video")).data[0].callId, incoming.callId);
  assert.equal((await request("?direction=outgoing")).data.length, 2);
  for (const suffix of [
    "?limit=51", "?limit=0", "?limit=2&limit=3", "?direction=sideways", "?status=ringing",
    "?type=secret", "?cursor=***", "?cursor=eyJhaCI6eyIkZ3QiOiJ4In19", "?userId=anything",
  ]) assert.equal((await request(suffix)).code, 400, suffix);

  const first = await request("?limit=2");
  assert.equal(first.hasMore, true);
  const second = await request("?limit=2&cursor=" + first.nextCursor);
  assert.deepEqual([...first.data, ...second.data].map(({ callId }) => callId), visible.data.map(({ callId }) => callId));
  assert.equal(second.hasMore, false);
  assert.equal(second.nextCursor, null);
  for (let index = 0; index < 54; index++) f.add();
  assert.equal((await request("?limit=20")).data.length, 20);
  assert.equal((await request("?limit=50")).data.length, 50);
  assert.equal(f.queryLimits.at(-1), 51);

  assert.deepEqual((await request("/" + outgoing.callId)).data, visible.data[2]);
  for (const row of [active, hidden, privateCall, { callId: randomUUID() }]) {
    assert.equal((await request("/" + row.callId)).code, 404);
  }
  assert.equal((await request("/invalid")).code, 400);
  assert.equal((await request("/" + outgoing.callId, { user: unrelated, method: "DELETE" })).code, 404);
  assert.equal((await request("/" + active.callId, { method: "DELETE" })).code, 404);
  assert.deepEqual(f.emitted, []);
  const deletes = await Promise.all([1, 2].map(() => request("/" + outgoing.callId, { method: "DELETE" })));
  assert.ok(deletes.every(({ code }) => code === 200));
  assert.deepEqual(outgoing.deletedFor.map(String), [String(alice)]);
  assert.equal((await request("/" + outgoing.callId)).code, 404);
  const otherView = await request("/" + outgoing.callId, { user: bob });
  assert.equal(otherView.data.direction, "incoming");
  assert.deepEqual(f.emitted, [
    { devices: ["a1", "a2"], event: "call:history-deleted", data: { callId: outgoing.callId } },
  ]);
});

test("history notifications follow acknowledged terminal writes and honor each participant's visibility", async (t) => {
  const f = fixture(t);
  const realLoad = Module._load;
  t.mock.method(Module, "_load", function (name, parent, ...args) {
    if (parent?.filename.endsWith("callPersistence.ts") && name === "../../models/CallRecord") {
      return {
        db: { readyState: 1 },
        createIndexes: async () => {},
        updateOne: (...options) => CallRecord.updateOne(...options),
      };
    }
    return realLoad.call(this, name, parent, ...args);
  });
  const { persistCallRecord } = require("../backend/socket/services/callPersistence.ts");
  const saved = deferred();
  f.setBeforeUpdate(() => saved.promise);
  const row = f.add({ status: "ringing" });
  const session = { ...row, callerId: String(alice), receiverId: String(bob), createdAt: initiatedAt, acceptedAt: initiatedAt };
  persistCallRecord(session, "completed", "hangup", String(alice));
  await settle();
  assert.deepEqual(f.emitted, []);
  saved.resolve();
  await settle();
  assert.deepEqual(f.emitted.map(({ devices, data, event }) => [devices, data.direction, event]), [
    [["a1", "a2"], "outgoing", "call:history-updated"],
    [["b1", "b2"], "incoming", "call:history-updated"],
  ]);
  assert.deepEqual(f.emitted[1].data.otherParticipant, { _id: String(alice), name: "Alice", pic: "/alice.png" });
  persistCallRecord(session, "completed", "hangup", String(alice));
  await settle();
  assert.equal(f.emitted.length, 2);
  const hidden = f.add({ status: "accepted", deletedFor: [alice] });
  persistCallRecord({ ...session, callId: hidden.callId }, "failed", "media_failed");
  await settle();
  assert.deepEqual(f.emitted.at(-1).devices, ["b1", "b2"]);
  assert.equal(f.emitted.length, 3);
  const log = t.mock.method(console, "error", () => {});
  f.setBeforeUpdate(async () => { throw new Error("database unavailable"); });
  persistCallRecord({ ...session, callId: randomUUID() }, "completed", "hangup");
  await settle();
  assert.equal(f.emitted.length, 3);
  assert.equal(log.mock.callCount(), 1);
});
