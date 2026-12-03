"use strict";

const assert = require("node:assert/strict");
const Module = require("node:module");
const { test } = require("node:test");
const { deferred, settle } = require("./support.cjs");
const CallRecord = require("../backend/models/CallRecord.ts").default;

const date = (seconds) => new Date(1_800_000_000_000 + seconds * 1000);
const party = { callerId: "507f1f77bcf86cd799439011", receiverId: "507f1f77bcf86cd799439012" };
const session = (overrides = {}) => ({
  callId: "test-call", ...party, type: "audio", createdAt: date(0),
  callerSocketId: "sensitive-socket", callerRecovery: { tokenHash: "sensitive-token" },
  mediaNegotiation: { offer: "sensitive-sdp", candidates: "sensitive-candidates" },
  ...overrides,
});

function fixture(t) {
  const rows = new Map();
  const writes = [];
  const model = {
    db: { readyState: 1 },
    async createIndexes() {},
    async updateOne(filter, update, options) {
      writes.push({ filter, update, options });
      await model.beforeWrite(update.$set, options);
      const current = rows.get(filter.callId);
      const matches = current && (filter.status.$exists === false
        ? current.status === undefined
        : filter.status.$in.includes(current.status));
      if (matches) rows.set(filter.callId, { ...current, ...update.$set });
      else if (options.upsert) {
        if (current) throw Object.assign(new Error("Duplicate"), { code: 11000, keyPattern: { callId: 1 } });
        rows.set(filter.callId, { ...update.$setOnInsert, ...update.$set });
      }
    },
    async beforeWrite() {},
  };
  const realLoad = Module._load;
  const path = require.resolve("../backend/socket/services/callPersistence.ts");
  t.mock.method(Module, "_load", function (name, parent, ...args) {
    if (parent?.filename === path && name === "../../models/CallRecord") return model;
    return realLoad.call(this, name, parent, ...args);
  });
  const { persistCallRecord: persist } = require(path);
  t.after(() => { delete require.cache[path]; });
  return { persist, model, rows, writes };
}

test("CallRecord has user references, validated lifecycle fields, timestamps and pagination indexes", async () => {
  for (const path of ["callerId", "receiverId", "endedBy"]) {
    assert.equal(CallRecord.schema.path(path).instance, "ObjectId");
    assert.equal(CallRecord.schema.path(path).options.ref, "users");
  }
  const record = new CallRecord({ callId: "schema", ...party, type: "video", status: "ringing", initiatedAt: date(0) });
  await record.validate();
  assert.deepEqual(record.deletedFor, []);
  assert.equal(record.endedAt, null);
  assert.equal(record.durationSeconds, 0);
  assert.ok(CallRecord.schema.path("createdAt"));
  assert.ok(CallRecord.schema.path("updatedAt"));
  record.endReason = "spoofed";
  record.durationSeconds = -1;
  record.status = "spoofed";
  await assert.rejects(record.validate(), (error) => {
    assert.deepEqual(Object.keys(error.errors).sort(), ["durationSeconds", "endReason", "status"]);
    return true;
  });
  assert.deepEqual(CallRecord.schema.indexes().map(([keys, options]) => [keys, !!options.unique]), [
    [{ callId: 1 }, true],
    [{ callerId: 1, initiatedAt: -1, _id: -1 }, false],
    [{ receiverId: 1, initiatedAt: -1, _id: -1 }, false],
  ]);
});

test("mocked MongoDB writes preserve first acceptance, connection and finalization timestamps", async (t) => {
  const { persist, rows, writes } = fixture(t);
  const call = session();
  persist(call, "ringing");
  persist(call, "ringing");
  await settle();
  assert.equal(rows.size, 1);
  assert.equal(rows.get(call.callId).status, "ringing");
  assert.equal(rows.get(call.callId).initiatedAt, call.createdAt);

  call.acceptedAt = date(2);
  persist(call, "accepted");
  await settle();
  persist({ ...call, acceptedAt: date(3) }, "accepted");
  await settle();
  assert.equal(rows.get(call.callId).answeredAt.getTime(), date(2).getTime());

  call.connectedAt = date(4);
  persist(call, "connected");
  await settle();
  persist({ ...call, connectedAt: date(5) }, "connected");
  await settle();
  assert.equal(rows.get(call.callId).connectedAt.getTime(), date(4).getTime());

  call.endedAt = date(8.9);
  persist(call, "completed", "hangup", call.callerId);
  await settle();
  persist({ ...call, endedAt: date(12) }, "failed", "media_failed", call.receiverId);
  persist({ ...call, endedAt: undefined }, "connected");
  persist({ ...call, endedAt: undefined }, "accepted");
  await settle();
  assert.equal(rows.get(call.callId).durationSeconds, 4);
  assert.equal(rows.get(call.callId).status, "completed");
  assert.equal(rows.get(call.callId).endedAt, call.endedAt);
  assert.equal(rows.get(call.callId).endedBy, call.callerId);
  assert.doesNotMatch(JSON.stringify(writes), /sensitive|socketId|recovery|candidate/i);
});

test("mocked MongoDB allows finalization to overtake delayed initiation and acceptance", async (t) => {
  const { persist, rows, model } = fixture(t);
  const ringing = deferred();
  const accepted = deferred();
  model.beforeWrite = ({ status }) => status === "ringing" ? ringing.promise
    : status === "accepted" ? accepted.promise : undefined;
  const call = session();
  persist({ ...call, endedAt: undefined, acceptedAt: undefined }, "ringing");
  call.acceptedAt = date(2);
  persist(call, "accepted");
  call.connectedAt = date(4);
  call.endedAt = date(8);
  persist(call, "completed", "hangup", call.callerId);
  await settle();
  accepted.resolve();
  ringing.resolve();
  await settle();
  assert.equal(rows.size, 1);
  const final = rows.get(call.callId);
  assert.equal(final.status, "completed");
  assert.equal(final.answeredAt, call.acceptedAt);
  assert.equal(final.connectedAt, call.connectedAt);
  assert.equal(final.durationSeconds, 4);
});

test("mocked MongoDB resolves concurrent insert and terminal writes using the guarded retry", async (t) => {
  const { persist, rows, model, writes } = fixture(t);
  const delayedFailure = deferred();
  model.beforeWrite = ({ status }) => status === "failed" ? delayedFailure.promise : undefined;
  const call = session({ endedAt: date(8), acceptedAt: date(2) });
  persist(call, "ringing");
  persist({ ...call, endedAt: date(7) }, "failed", "participant_disconnected", call.receiverId);
  persist(call, "completed", "hangup", call.callerId);
  await settle();
  delayedFailure.resolve();
  await settle();
  assert.equal(rows.size, 1);
  assert.equal(rows.get(call.callId).status, "completed");
  assert.equal(rows.get(call.callId).durationSeconds, 0);
  assert.equal(rows.get(call.callId).endedAt, call.endedAt);
  assert.equal(writes.filter((write) => !write.options.upsert).length, 1);
});

test("persistence logs failure safely and later transitions can reconstruct missing records", async (t) => {
  const { persist, rows, writes, model } = fixture(t);
  const log = t.mock.method(console, "error", () => {});
  const call = session();
  model.db.readyState = 0;
  persist(call, "ringing");
  await settle();
  assert.equal(writes.length, 0);
  model.db.readyState = 1;
  const index = t.mock.method(model, "createIndexes", async () => { throw new Error("sensitive connection detail"); });
  persist(call, "ringing");
  await settle();
  assert.equal(writes.length, 0);
  index.mock.mockImplementation(async () => {});
  model.beforeWrite = async ({ status }) => {
    if (status === "accepted") throw new Error("sensitive database detail");
  };
  call.acceptedAt = date(1);
  persist(call, "accepted");
  await settle();
  call.endedAt = date(2);
  persist(call, "failed", "media_failed", call.callerId);
  await settle();
  assert.equal(rows.get(call.callId).status, "failed");
  assert.equal(rows.get(call.callId).answeredAt, call.acceptedAt);
  assert.equal(rows.get(call.callId).durationSeconds, 0);
  assert.equal(index.mock.callCount(), 2);
  assert.equal(log.mock.callCount(), 3);
  assert.doesNotMatch(JSON.stringify(log.mock.calls.map(({ arguments: args }) => args)), /sensitive/i);
});
