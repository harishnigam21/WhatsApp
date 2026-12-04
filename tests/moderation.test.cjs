"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");
require("./support.cjs");
const { Types } = require("../backend/node_modules/mongoose");
const ChatReport = require("../backend/models/ChatReport.ts").default;
const { requireModerator } = require("../backend/middlewares/moderationAccess.ts");
const { listContactReports, reviewContactReport } = require("../backend/controllers/Moderation.ts");

const response = () => ({
  code: 200,
  set(key, value) { this[key] = value; return this; },
  status(code) { this.code = code; return this; },
  json(body) { this.body = body; return this; },
});

test("moderation access is denied by default and uses only the authenticated account ID", (t) => {
  const moderator = String(new Types.ObjectId());
  const outsider = String(new Types.ObjectId());
  const previous = process.env.MODERATOR_USER_IDS;
  t.after(() => {
    if (previous === undefined) delete process.env.MODERATOR_USER_IDS;
    else process.env.MODERATOR_USER_IDS = previous;
  });
  delete process.env.MODERATOR_USER_IDS;
  const unavailable = response();
  let admitted = 0;
  const next = () => { admitted++; };
  requireModerator({ user: { _id: moderator } }, unavailable, next);
  assert.equal(unavailable.code, 403);
  assert.equal(unavailable["Cache-Control"], "private, no-store");

  process.env.MODERATOR_USER_IDS = ` ${moderator.toUpperCase()} `;
  const forbidden = response();
  requireModerator({ user: { _id: outsider }, body: { userId: moderator } }, forbidden, next);
  requireModerator({ user: { _id: moderator } }, response(), next);
  assert.equal(forbidden.code, 403);
  assert.equal(admitted, 1);
});

test("moderators can page legacy pending reports and a stale resolution cannot overwrite a newer report", async (t) => {
  const moderator = String(new Types.ObjectId());
  const reported = String(new Types.ObjectId());
  const createdAt = new Date("2026-12-04T00:00:00Z");
  const rows = Array.from({ length: 26 }, () => ({ _id: `${new Types.ObjectId()}:${reported}`, createdAt }));
  let pipeline;
  t.mock.method(ChatReport, "aggregate", async (stages) => { pipeline = stages; return rows; });
  const page = response();
  await listContactReports({ query: {} }, page);
  assert.deepEqual(pipeline[0].$match.$and[0], { $or: [{ state: "pending" }, { state: null }] });
  assert.deepEqual(pipeline[1], { $sort: { createdAt: -1, _id: -1 } });
  assert.deepEqual(pipeline[3].$lookup.pipeline, [{ $project: { _id: 0, name: 1 } }]);
  assert.equal(page.body.items.length, 25);
  await listContactReports({ query: { state: "dismissed", cursor: page.body.next } }, response());
  assert.deepEqual(pipeline[0].$match.$and, [
    { state: "dismissed" },
    { $or: [{ createdAt: { $lt: createdAt } }, { createdAt, _id: { $lt: rows[24]._id } }] },
  ]);

  let filter;
  let update;
  let updated = { state: "resolved", revision: 3 };
  t.mock.method(ChatReport, "findOneAndUpdate", (query, changes) => {
    filter = query;
    update = changes;
    return { select: () => ({ lean: async () => updated }) };
  });
  const request = { params: { id: rows[0]._id }, user: { _id: moderator }, body: { decision: "resolved", revision: 2, note: "$reviewed" } };
  const saved = response();
  await reviewContactReport(request, saved);
  assert.equal(filter._id, rows[0]._id);
  assert.deepEqual(filter.$and[1], { revision: 2 });
  const entry = update[0].$set.reviews.$concatArrays[1][0];
  assert.equal(String(entry.reviewer), moderator);
  assert.equal(entry.reportReason, "$reason");
  assert.deepEqual(entry.note, { $literal: "$reviewed" });
  assert.equal(saved.body.revision, 3);

  updated = null;
  const conflict = response();
  await reviewContactReport(request, conflict);
  assert.equal(conflict.code, 409);
});
