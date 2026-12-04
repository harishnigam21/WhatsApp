"use strict";

const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const Module = require("node:module");
const { test } = require("node:test");
require("./support.cjs");
const mongoose = require("../backend/node_modules/mongoose");

test("forwarding scopes sources, persists recipient unread state, and retries without duplicate delivery", async (t) => {
  const timer = require("../backend/models/ChatTimer.ts").default;
  t.mock.method(timer, "findById", () => ({ select() { return this; }, lean() { return this; }, session() {}, then(resolve) { resolve(null); } }));
  const newId = () => new mongoose.Types.ObjectId().toString();
  const sender = newId();
  const online = newId();
  const offline = newId();
  const blocked = newId();
  const source = { _id: newId(), content: "Original caption", expiresAt: new Date(Date.now() + 60_000), attachments: [{ url: "https://example.com/photo", name: "Photo" }] };
  const deleted = newId();
  const writes = [];
  const unreadWrites = [];
  const queued = [];
  const events = [];
  let sourceFilter;
  const devices = new Map([[sender, new Set(["sender-device"])], [online, new Set(["recipient-device"])]]);
  const load = Module._load;
  const query = (value) => ({
    select() { return this; },
    session() { return this; },
    lean() { return this; },
    then(fulfill, reject) { return Promise.resolve(value).then(fulfill, reject); },
  });
  t.mock.method(mongoose.connection, "transaction", (work) => work({}));
  t.mock.method(Module, "_load", function (name, parent, ...args) {
    if (parent?.filename.endsWith("ForwardMessages.ts")) {
      if (name === "../models/Message") return {
        init: async () => {},
        find: (filter) => {
          if (!filter.clientMessageId) {
            sourceFilter = filter;
            return query(filter._id.$in.includes(source._id) ? [source] : []);
          }
          return query(writes.filter((message) =>
            filter.sender_id === message.sender_id && filter.receiver_id === message.receiver_id &&
            filter.clientMessageId.$in.includes(message.clientMessageId)));
        },
        create: async (input) => {
          const messages = input.map((message) => ({
            ...message, _id: newId(), createdAt: new Date(), starred: [], deletedFor: [], inTrash: [],
          }));
          writes.push(...messages);
          return messages;
        },
      };
      if (name === "../models/Conversation") return { updateOne: async (_, update) => unreadWrites.push(update) };
      if (name === "../models/NotDelivered") return { insertMany: async (items) => queued.push(...items) };
      if (name === "../models/User") return { exists: () => query(true) };
      if (name === "../server") return {
        io: { to: (to) => ({ emit: (event, data) => events.push({ to, event, data }) }) },
      };
      if (name === "../socket/services/chatBlocking") return { isChatBlocked: async (_, recipient) => recipient === blocked };
      if (name === "../socket/services/messageSenderProfile") return { messageSenderProfile: async (_id) => ({ _id }) };
      if (name === "../socket/services/userSocketIds") return { userSocketIds: devices };
    }
    return load.call(this, name, parent, ...args);
  });
  const { forwardMessages } = require("../backend/controllers/ForwardMessages.ts");
  const response = {
    status(code) { this.code = code; return this; },
    json(body) { this.body = body; return this; },
  };
  const request = { user: { _id: sender }, body: {
    requestId: randomUUID(), messageIds: [source._id], recipientIds: [online, offline, blocked],
  } };
  await forwardMessages(request, response);
  assert.deepEqual(response.body.results.map(({ recipientId, success }) => [recipientId, success]), [
    [online, true], [offline, true], [blocked, false],
  ]);
  assert.deepEqual(sourceFilter.$or, [{ sender_id: sender }, { receiver_id: sender }]);
  assert.deepEqual(sourceFilter.deletedFor, { $ne: sender });
  assert.deepEqual(sourceFilter.inTrash, { $ne: sender });
  assert.deepEqual(sourceFilter.deletedForEveryone, { $ne: true });
  assert.equal(writes.length, 2);
  assert.deepEqual(response.body.results[0].messageData[0].attachments, source.attachments);
  assert.equal(response.body.results[0].messageData[0].forwarded, true);
  assert.equal(response.body.results[0].messageData[0].expiresAt, source.expiresAt);
  assert.deepEqual(unreadWrites.map(({ $addToSet }) => $addToSet), [
    { [`unreadCounts.${online}`]: { $each: [writes[0]._id] } },
    { [`unreadCounts.${offline}`]: { $each: [writes[1]._id] } },
  ]);
  assert.deepEqual(queued, [{ sender_id: sender, receiver_id: offline, message_id: writes[1]._id }]);
  assert.equal(events.filter(({ event }) => event === "newMessage").length, 1);

  await forwardMessages({ ...request, body: { ...request.body, recipientIds: [offline] } }, response);
  assert.equal(response.body.results[0].messageData[0]._id, writes[1]._id);
  assert.equal(writes.length, 2);
  await forwardMessages({ ...request, body: { requestId: randomUUID(), messageIds: [deleted], recipientIds: [online] } }, response);
  assert.equal(response.body.results[0].success, false);
  assert.equal(writes.length, 2);
});
