"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");
const Module = require("node:module");
const { randomUUID } = require("node:crypto");
const { runInNewContext } = require("node:vm");
const { deferred } = require("./support.cjs");
const mongoose = require("../backend/node_modules/mongoose");
const { encodeChatCursor, parseChatPage } = require("../backend/controllers/chatPagination.ts");
const { refreshAccessToken } = require("../frontend/src/utils/authenticatedApi.ts");
const { initializeSiteTheme } = require("../frontend/src/utils/siteTheme.ts");
const { default: chatReducer, addSenderMessage, setSelectedContact } = require("../frontend/src/redux/slices/ChatSlice.ts");

test("the initial site theme honors a saved choice before falling back to the device setting", () => {
  function readTheme(saved, deviceDark) {
    const document = { documentElement: { dataset: {} } };
    runInNewContext(initializeSiteTheme, {
      document, localStorage: { getItem: () => saved }, matchMedia: () => ({ matches: deviceDark }),
    });
    return document.documentElement.dataset.theme;
  }
  assert.equal(readTheme("light", true), "light");
  assert.equal(readTheme("dark", false), "dark");
  assert.equal(readTheme(null, false), "light");
  assert.equal(readTheme("invalid", true), "dark");
});

test("a sent message synced to another browser creates a chat without adding unread messages", () => {
  const recipient = { _id: "recipient", name: "Recipient", fullPhone: "123", pic: null };
  const data = { _id: "text", sender_id: "sender", receiver_id: recipient._id, createdAt: new Date() };
  let state = chatReducer(undefined, addSenderMessage({ data, recipient }));
  assert.equal(state.activeContacts[0].unread, 0);
  state = chatReducer(state, setSelectedContact({ _id: recipient._id, messages: [] }));
  state = chatReducer(state, addSenderMessage({ data, recipient }));
  state = chatReducer(state, addSenderMessage({ data, recipient }));
  assert.equal(state.activeContacts[0].unread, 0);
  assert.deepEqual(state.selectedContact.messages, [data]);
});

test("chat library and invitation lookups are scoped to the signed-in user", async (t) => {
  const owner = new mongoose.Types.ObjectId();
  const contact = new mongoose.Types.ObjectId();
  let filter;
  let savedContactFilter;
  let profile = { _id: contact };
  const saved = { name: "Saved contact", fullPhone: "+12025550101" };
  const queryResult = (value) => ({ select: () => ({ lean: async () => value }) });
  const originalLoad = Module._load;
  t.mock.method(Module, "_load", function (name, parent, ...args) {
    if (parent?.filename.endsWith("controllers\\Chat.ts") || parent?.filename.endsWith("controllers/Chat.ts")) {
      if (name === "../models/Message") return { aggregate: async ([stage]) => { filter = stage.$match; return []; } };
      if (name === "../config/redis_connect") return { get: async () => profile && JSON.stringify(profile) };
      if (name === "../models/User") return { findById: () => queryResult(null), findOne: () => queryResult(null) };
      if (name === "../models/Contacts") return { findOne: (value) => {
        savedContactFilter = value;
        return queryResult(String(value.userId) === String(owner) ? saved : null);
      } };
    }
    return originalLoad.call(this, name, parent, ...args);
  });
  const { getChat } = require("../backend/controllers/Chat.ts");
  const response = { status(code) { this.code = code; return this; }, json(body) { this.body = body; } };
  const request = { params: { id: String(contact) }, query: { view: "starred" }, user: { _id: owner } };
  await getChat(request, response);
  assert.equal(response.code, 200);
  assert.deepEqual(response.body, { messages: [], next: null });
  assert.deepEqual(filter.starred, owner);
  assert.deepEqual(filter.deletedFor, { $ne: owner });
  assert.deepEqual(filter.inTrash, { $nin: [owner] });
  assert.deepEqual(filter.$or, [
    { sender_id: owner, receiver_id: contact },
    { sender_id: contact, receiver_id: owner },
  ]);
  request.query = { view: "search", q: "a.*" };
  await getChat(request, response);
  assert.ok(filter.content.test("a.*"));
  assert.ok(!filter.content.test("abc"));

  profile = null;
  request.query = {};
  await getChat(request, response);
  assert.equal(response.code, 404);
  assert.deepEqual(savedContactFilter, { _id: String(contact), userId: owner });
  assert.deepEqual(response.body.inviteContact, saved);
  await getChat({ ...request, user: { _id: new mongoose.Types.ObjectId() } }, response);
  assert.equal(response.body.inviteContact, null);
});

test("chat pagination validates limits and encodes both parts of its ordering key", () => {
  const date = new Date("2026-12-03T12:00:00.000Z");
  const id = new mongoose.Types.ObjectId();
  const cursor = encodeChatCursor({ createdAt: date, _id: id });
  assert.deepEqual(parseChatPage("20", cursor), { limit: 20, cursor: { date, id } });
  assert.deepEqual(parseChatPage(undefined, date.toISOString()), { limit: 20, cursor: { date, id: null } });
  for (const limit of ["51", "0", ["20"], "1.5"]) assert.equal(parseChatPage(limit, cursor), null);
  assert.equal(parseChatPage("20", "invalid"), null);
});

test("concurrent refresh consumers share the request and each receive a readable response", async (t) => {
  const pending = deferred();
  const fetch = t.mock.method(globalThis, "fetch", () => pending.promise);
  const first = refreshAccessToken();
  const second = refreshAccessToken();
  assert.equal(fetch.mock.callCount(), 1);
  pending.resolve(Response.json({ success: true }));
  const responses = await Promise.all([first, second]);
  assert.deepEqual(await Promise.all(responses.map((response) => response.json())), [{ success: true }, { success: true }]);
});

test("a lost text acknowledgement can be retried with the same message ID", async (t) => {
  const sender = new mongoose.Types.ObjectId().toString();
  const receiver = new mongoose.Types.ObjectId().toString();
  let handler;
  let saved;
  let commits = 0;
  const originalLoad = Module._load;
  t.mock.method(Module, "_load", function (name, parent, ...args) {
    if (parent?.filename.endsWith("sendMessage.ts")) {
      if (name === "../../models/Message") return {
        init: async () => {},
        findOne: async () => saved,
        create: async ([item]) => [saved = { ...item, _id: new mongoose.Types.ObjectId(), createdAt: new Date() }],
      };
      if (name === "../../models/Conversation") return { updateOne: async () => { commits++; } };
      if (name === "../../models/NotDelivered") return { create: async () => {} };
    }
    return originalLoad.call(this, name, parent, ...args);
  });
  t.mock.method(mongoose.connection, "transaction", (work) => work({}));
  const { sendMessage } = require("../backend/socket/handlers/sendMessage.ts");
  sendMessage({}, { data: { userId: sender }, on: (_, listener) => { handler = listener; } });
  const payload = { receiver_id: receiver, content: "hello", clientMessageId: randomUUID() };
  let acknowledgement;
  await handler(payload, undefined);
  await handler(payload, (data) => { acknowledgement = data.sendMessage; });
  assert.equal(commits, 1);
  assert.equal(acknowledgement.success, true);
  assert.equal(acknowledgement.messageData._id, saved._id);
  await handler({ ...payload, content: "different" }, (data) => { acknowledgement = data.sendMessage; });
  assert.equal(acknowledgement.success, false);
  assert.equal(commits, 1);
});
