"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");
require("./support.cjs");
const { Types } = require("../backend/node_modules/mongoose");
const Message = require("../backend/models/Message.ts").default;
const { getStarredMessages } = require("../backend/controllers/StarredMessages.ts");
const { encodeChatCursor } = require("../backend/controllers/chatPagination.ts");

test("the account-wide starred list scopes results and pagination to the signed-in user", async (t) => {
  const owner = new Types.ObjectId();
  const contactId = new Types.ObjectId();
  const createdAt = new Date("2026-12-04T08:00:00Z");
  const rows = [new Types.ObjectId(), new Types.ObjectId()].map((_id) => ({ _id, createdAt, contactId }));
  let pipeline;
  t.mock.method(Message, "aggregate", async (stages) => {
    pipeline = stages;
    return rows;
  });
  const response = {
    status(code) { this.code = code; return this; },
    json(body) { this.body = body; return this; },
  };
  const request = { user: { _id: owner }, query: { limit: "1" } };
  await getStarredMessages(request, response);

  const match = pipeline[0].$match;
  assert.deepEqual(match.starred, owner);
  assert.deepEqual(match.$or, [{ sender_id: owner }, { receiver_id: owner }]);
  assert.deepEqual(match.deletedFor, { $ne: owner });
  assert.deepEqual(match.inTrash, { $ne: owner });
  assert.deepEqual(match.deletedForEveryone, { $ne: true });
  assert.deepEqual(pipeline[1], { $sort: { createdAt: -1, _id: -1 } });
  assert.deepEqual(pipeline[2], { $limit: 2 });
  assert.deepEqual(response.body, { messages: [rows[0]], next: encodeChatCursor(rows[0]) });

  await getStarredMessages({ ...request, query: { limit: "1", cursor: response.body.next } }, response);
  assert.deepEqual(pipeline[0].$match.$and[0], { $or: [
    { createdAt: { $lt: createdAt } },
    { createdAt, _id: { $lt: rows[0]._id } },
  ] });
  assert.ok(pipeline[0].$match.$and[1].$or[1].expiresAt.$gt instanceof Date);

  await getStarredMessages({ ...request, query: { limit: "51" } }, response);
  assert.equal(response.code, 400);
  assert.equal(Message.aggregate.mock.callCount(), 2);
});
