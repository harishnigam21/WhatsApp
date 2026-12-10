"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");
const Module = require("node:module");
const { randomUUID } = require("node:crypto");
const { runInNewContext } = require("node:vm");
const { deferred } = require("./support.cjs");
const mongoose = require("../backend/node_modules/mongoose");
const { createChatInvitation, invitationInviter } = require("../backend/utils/chatInvitation.ts");
const { encodeChatCursor, parseChatPage } = require("../backend/controllers/chatPagination.ts");
const { refreshAccessToken } = require("../frontend/src/utils/authenticatedApi.ts");
const { initializeSiteTheme } = require("../frontend/src/utils/siteTheme.ts");
const { lastSeen } = require("../frontend/src/utils/dateFormats.ts");
const {
  default: chatReducer,
  addReceiverMessage,
  addSenderMessage,
  markSeen,
  markUserOnline,
  markUserOffline,
  pruneExpiredMessages,
  setSelectedContact,
  updateChatPreference,
  updateChatUnread,
} = require("../frontend/src/redux/slices/ChatSlice.ts");

test("last seen ages with the clock and only presence events change chat availability", () => {
  const timestamp = new Date("2026-12-04T10:00:00Z");
  assert.equal(lastSeen(timestamp.toISOString(), +timestamp + 2 * 60_000), "2 minutes ago");
  assert.equal(lastSeen(timestamp, +timestamp + 7 * 60_000), "7 minutes ago");

  const message = { _id: "m", sender_id: "peer", receiver_id: "owner", seen: "semiseen", createdAt: new Date(+timestamp + 60_000) };
  let state = chatReducer(undefined, setSelectedContact({ _id: "peer", status: false, lastSeen: timestamp, messages: [] }));
  state = chatReducer(state, addReceiverMessage({ data: message }));
  state = chatReducer(state, markSeen({ msg_id: "older", receiver_id: "peer" }));
  assert.equal(state.selectedContact.status, false);
  assert.equal(state.selectedContact.lastSeen, timestamp);
  state = chatReducer(state, markUserOnline("peer"));
  assert.equal(state.selectedContact.status, true);
  state = chatReducer(state, markUserOffline({ userId: "peer", lastSeen: message.createdAt }));
  assert.equal(state.selectedContact.status, false);
  assert.equal(state.selectedContact.lastSeen, message.createdAt);
});

test("local expiry removes message content, attachment references, and quotes", () => {
  const now = Date.now();
  const expiresAt = new Date(now).toISOString();
  const expired = { _id: "old", sender_id: "peer", content: "expired", expiresAt, attachments: [{ url: "old.jpg" }] };
  const reply = { _id: "new", sender_id: "me", content: "ok", replyToId: expired._id, replyPreview: { content: "expired", expiresAt } };
  const state = chatReducer(undefined, setSelectedContact({ _id: "peer", messages: [expired, reply] }));
  const updated = chatReducer(state, pruneExpiredMessages({ now }));
  assert.deepEqual(updated.selectedContact.messages, [{ ...reply, replyPreview: undefined }]);
});

test("expiry removes unread references and only deletes unshared attachments", async (t) => {
  const id = new mongoose.Types.ObjectId();
  const sender = new mongoose.Types.ObjectId();
  const recipient = new mongoose.Types.ObjectId();
  const previous = new mongoose.Types.ObjectId();
  const expired = { _id: id, sender_id: sender, receiver_id: recipient, attachments: [
    { public_id: "unshared", resource_type: "image" },
    { public_id: "shared", resource_type: "image" },
  ] };
  const conversation = {
    lastMessage: new Map([[String(sender), id], [String(recipient), id]]),
    unreadCounts: new Map([[String(recipient), [id, previous]]]),
    save: async () => {},
  };
  const writes = [];
  const removedAssets = [];
  const events = [];
  let removedQueue;
  const load = Module._load;
  t.mock.method(Module, "_load", function (name, parent, ...args) {
    if (parent?.filename.endsWith("expireMessages.ts")) {
      if (name === "../../models/Message") return {
        find: () => ({ sort: () => ({ limit: () => ({ select: () => ({ lean: async () => [expired] }) }) }) }),
        findOne: (filter) => {
          assert.ok(filter.$and[0].$or[1].expiresAt.$gt instanceof Date);
          return { session: () => ({ sort: () => ({ select: async () => ({ _id: previous }) }) }) };
        },
        updateOne: async (_filter, update) => { writes.push(update); return { modifiedCount: 1 }; },
        exists: async (filter) => filter.attachments.$elemMatch.public_id === "shared",
      };
      if (name === "../../models/Conversation") return { findOne: () => ({ session: async () => conversation }) };
      if (name === "../../models/NotDelivered") return { deleteMany: async (filter) => { removedQueue = filter; } };
      if (name === "../../utils/cloudinary") return { uploader: { destroy: async (asset) => {
        removedAssets.push(asset);
        return { result: "ok" };
      } } };
      if (name === "./userSocketIds") return { userSocketIds: new Map([[String(sender), new Set(["sender"])], [String(recipient), new Set(["receiver"])]]) };
    }
    return load.call(this, name, parent, ...args);
  });
  t.mock.method(mongoose.connection, "transaction", (work) => work({}));
  const { expireMessages } = require("../backend/socket/services/expireMessages.ts");
  await expireMessages({ to: (devices) => ({ emit: (event, payload) => events.push({ devices, event, payload }) }) });
  assert.deepEqual(conversation.unreadCounts.get(String(recipient)), [previous]);
  assert.deepEqual([...conversation.lastMessage.values()], [previous, previous]);
  assert.deepEqual(removedQueue, { message_id: id });
  assert.deepEqual(removedAssets, ["unshared"]);
  assert.equal(writes[0].$unset.content, "");
  assert.equal(writes.at(-1).$unset.attachments, "");
  assert.equal(events.length, 2);
  assert.ok(events.every(({ event, payload }) => event === "messageExpired" && payload.id === String(id)));
});

test("invitation links bind attribution to the verified recipient without disclosing their number", (t) => {
  const previousSecret = process.env.REFRESH_TOKEN_KEY;
  process.env.REFRESH_TOKEN_KEY = "fixture-referral-signing-secret";
  t.after(() => {
    if (previousSecret === undefined) delete process.env.REFRESH_TOKEN_KEY;
    else process.env.REFRESH_TOKEN_KEY = previousSecret;
  });
  const inviter = String(new mongoose.Types.ObjectId());
  const target = "+12025550101";
  const token = createChatInvitation(inviter, target);
  const claims = Buffer.from(token.split(".")[1], "base64url").toString("utf8");
  assert.equal(claims.includes(target), false);
  assert.equal(String(invitationInviter(token, target)), inviter);
  assert.equal(invitationInviter(token, "+12025550102"), null);
  assert.equal(invitationInviter(`${token}altered`, target), null);
  assert.equal(String(invitationInviter(createChatInvitation(inviter), target)), inviter);
});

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

test("archived conversations retain unread counts across deliveries, opening, and unarchiving", () => {
  const peer = { _id: "peer", name: "Peer", fullPhone: "123", pic: "" };
  const incoming = (id, content, attachments) => addReceiverMessage({
    sender: peer,
    data: { _id: id, sender_id: peer._id, receiver_id: "owner", createdAt: new Date(), seen: "semiseen", content, attachments },
  });
  const text = incoming("text", "Hello");
  const photo = incoming("photo", null, [{ name: "Photo" }]);
  let state = chatReducer(undefined, updateChatPreference({ contactId: peer._id, archived: true }));
  state = chatReducer(state, text);
  state = chatReducer(state, text);
  state = chatReducer(state, photo);
  assert.equal(state.preferences[peer._id].archived, true);
  assert.equal(state.activeContacts[0].unread, 2);
  assert.equal(state.activeContacts[0].lastMessage._id, "photo");

  state = chatReducer(state, setSelectedContact({ _id: peer._id, messages: [text.payload.data, photo.payload.data] }));
  state = chatReducer(state, updateChatUnread({ contactId: peer._id, unread: 0 }));
  assert.equal(state.activeContacts[0].unread, 0);
  assert.equal(state.preferences[peer._id].archived, true);

  state = chatReducer(state, incoming("later", "New message"));
  assert.equal(state.activeContacts[0].unread, 1);
  state = chatReducer(state, updateChatPreference({ contactId: peer._id, archived: false }));
  assert.equal(state.activeContacts[0].unread, 1);
  assert.equal(state.preferences[peer._id].archived, false);
});

test("chat preferences and bulk unread apply only to the signed-in account", async (t) => {
  const owner = new mongoose.Types.ObjectId().toString();
  const peer = new mongoose.Types.ObjectId().toString();
  const other = new mongoose.Types.ObjectId().toString();
  const events = [];
  let query;
  let update;
  let visibleChatsQuery;
  let unreadWrites;
  let historyWrite;
  let conversationWrite;
  let preferenceReset;
  const session = {};
  const findResult = (rows) => ({
    lean: async () => rows,
    session: (actualSession) => {
      assert.equal(actualSession, session);
      return { lean: async () => rows };
    },
  });
  t.mock.method(mongoose.connection, "transaction", (work) => work(session));
  const originalLoad = Module._load;
  t.mock.method(Module, "_load", function (name, parent, ...args) {
    if (parent?.filename.endsWith("ChatPreferences.ts")) {
      if (name === "../server") return {
        userSocketIds: new Map([[owner, new Set(["owner-device"])], [peer, new Set(["peer-device"])]]),
        io: { to: (devices) => ({ emit: (event, payload) => events.push({ devices, event, payload }) }) },
      };
      if (name === "../models/Conversation") return {
        updateMany: async (filter, changes, options) => { conversationWrite = { filter, changes, options }; },
        find: (filter) => {
          visibleChatsQuery = filter;
          return { select: () => findResult([
            { participants: [owner, peer] },
            { participants: [owner, other] },
          ]) };
        },
      };
      if (name === "../models/Message") return {
        updateMany: async (filter, changes, options) => { historyWrite = { filter, changes, options }; },
      };
      if (name === "../models/ChatPreference") return {
        findOneAndUpdate: (filter, changes, options) => {
          preferenceReset = { filter, changes, options };
          return { select: () => ({ lean: async () => null }) };
        },
        find: (filter) => {
          query = filter;
          return { select: () => findResult(unreadWrites
            ? [{ contactId: other, markedUnread: true }]
            : [{ contactId: peer, favorite: true, ...filter.contactId && { archived: true } }]) };
        },
        bulkWrite: async (operations, options) => {
          assert.equal(options.session, session);
          unreadWrites = operations;
        },
        findByIdAndUpdate: (id, changes) => {
          update = { id, changes };
          return { select: () => ({ lean: () => ({ orFail: async () => ({ contactId: peer, favorite: true, archived: true }) }) }) };
        },
      };
    }
    return originalLoad.call(this, name, parent, ...args);
  });

  const { clearPersonalChat, deletePersonalChat, getChatPreferences, markAllChatsUnread, updateChatPreference: patch } = require("../backend/controllers/ChatPreferences.ts");
  const response = { json(body) { this.body = body; } };
  const request = { user: { _id: owner }, params: { id: peer }, body: { archived: true, owner: peer } };
  await getChatPreferences(request, response);
  assert.deepEqual(query, { owner });
  assert.deepEqual(response.body, [{ contactId: peer, favorite: true, archived: false, pinned: false, markedUnread: false }]);
  await patch(request, response);
  assert.deepEqual(update, { id: `${owner}:${peer}`, changes: { $set: { archived: true }, $setOnInsert: { owner, contactId: peer } } });
  assert.deepEqual(events, [{ devices: ["owner-device"], event: "chatPreferenceUpdated", payload: response.body }]);

  await markAllChatsUnread(request, response);
  assert.equal(String(visibleChatsQuery.participants), owner);
  assert.equal(String(visibleChatsQuery.hiddenFor.$ne), owner);
  assert.deepEqual(unreadWrites.map(({ updateOne }) => updateOne.filter._id), [`${owner}:${other}`]);
  assert.deepEqual(unreadWrites[0].updateOne.update.$set, { markedUnread: true });
  assert.deepEqual(response.body, [{ contactId: other, archived: false, pinned: false, markedUnread: true }]);
  assert.deepEqual(events.at(-1), { devices: ["owner-device"], event: "chatPreferenceUpdated", payload: response.body[0] });

  await clearPersonalChat(request, response);
  assert.equal(String(historyWrite.changes.$addToSet.inTrash), owner);
  assert.equal(historyWrite.filter.$or.length, 2);
  assert.deepEqual(conversationWrite.filter.participants.map(String), [owner, peer].sort());
  assert.equal(conversationWrite.changes.$addToSet, undefined);
  assert.deepEqual(conversationWrite.changes.$unset, { [`lastMessage.${owner}`]: "", [`unreadCounts.${owner}`]: "" });
  assert.deepEqual(preferenceReset.changes.$set, { markedUnread: false });
  for (const write of [historyWrite, conversationWrite, preferenceReset]) assert.equal(write.options.session, session);

  await deletePersonalChat(request, response);
  assert.equal(String(conversationWrite.changes.$addToSet.hiddenFor), owner);
  assert.deepEqual(preferenceReset.changes.$set, { archived: false, pinned: false, markedUnread: false });
  assert.deepEqual(events.at(-1), { devices: ["owner-device"], event: "chatChanged", payload: { contactId: peer } });
});

test("reading a conversation leaves newer arrivals unread and receipts only the messages cleared", async (t) => {
  const owner = new mongoose.Types.ObjectId().toString();
  const peer = new mongoose.Types.ObjectId().toString();
  const initial = new mongoose.Types.ObjectId();
  const newer = new mongoose.Types.ObjectId();
  const boundary = { _id: initial, createdAt: new Date() };
  const session = { withTransaction: (work) => work(), endSession: async () => {} };
  let handler;
  let boundaryQuery;
  let readQuery;
  let unreadUpdate;
  let marked;
  const events = [];
  const originalLoad = Module._load;
  t.mock.method(mongoose, "startSession", async () => session);
  t.mock.method(Module, "_load", function (name, parent, ...args) {
    if (parent?.filename.endsWith("seenAll.ts")) {
      if (name === "../services/userSocketIds") return {
        userSocketIds: new Map([[owner, new Set(["reader-device"])], [peer, new Set(["sender-device"])]]),
      };
      if (name === "../../models/Conversation") return {
        findOne: () => ({ session: () => ({ select: async () => ({ _id: "chat", unreadCounts: new Map([[owner, [initial, newer]]]) }) }) }),
        updateOne: async (_, update) => { unreadUpdate = update; },
      };
      if (name === "../../models/Message") return {
        findOne: (query) => {
          boundaryQuery = query;
          return { session: () => ({ select: async () => boundary }) };
        },
        find: (query) => {
          readQuery = query;
          return { session: () => ({ select: () => ({ lean: async () => [{ _id: initial }] }) }) };
        },
        updateMany: async (query) => { marked = query; },
      };
    }
    return originalLoad.call(this, name, parent, ...args);
  });
  const { seenAll } = require("../backend/socket/handlers/seenAll.ts");
  seenAll({ to: (devices) => ({ emit: (event, data) => events.push({ devices, event, data }) }) },
    { data: { userId: owner }, on: (_, listener) => { handler = listener; } });
  await handler({ sender_id: peer, throughMessageId: String(initial) }, (response) => {
    assert.equal(response.seenAll.success, true);
  });
  assert.deepEqual(boundaryQuery.$or, [{ sender_id: peer, receiver_id: owner }, { sender_id: owner, receiver_id: peer }]);
  assert.deepEqual(readQuery.$or, [
    { createdAt: { $lt: boundary.createdAt } },
    { createdAt: boundary.createdAt, _id: { $lte: initial } },
  ]);
  assert.deepEqual(unreadUpdate, { $pull: { [`unreadCounts.${owner}`]: { $in: [initial] } } });
  assert.deepEqual(marked._id, { $in: [initial] });
  assert.deepEqual(events, [
    { devices: ["reader-device"], event: "chatUnreadUpdated", data: { contactId: peer, unread: 1, unreadMessageIds: [String(newer)], readMessageIds: [String(initial)] } },
    { devices: ["sender-device"], event: "allSeen", data: { allSeenBy: owner, messageIds: [String(initial)] } },
  ]);
});

test("chat library and invitation lookups are scoped to the signed-in user", async (t) => {
  const owner = new mongoose.Types.ObjectId();
  const contact = new mongoose.Types.ObjectId();
  let filter;
  let quoteFilter;
  let savedContactFilter;
  let profile = { _id: contact };
  const saved = { name: "Saved contact", fullPhone: "+12025550101" };
  const queryResult = (value) => ({ select: () => ({ lean: async () => value }) });
  const originalLoad = Module._load;
  t.mock.method(Module, "_load", function (name, parent, ...args) {
    if (parent?.filename.endsWith("controllers\\Chat.ts") || parent?.filename.endsWith("controllers/Chat.ts")) {
      if (name === "../models/Message") return {
        collection: { name: "messages" },
        aggregate: async (pipeline) => {
          filter = pipeline[0].$match;
          quoteFilter = pipeline.find((stage) => stage.$lookup)?.$lookup.pipeline[0].$match;
          return [];
        },
      };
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
  const { $and: quoteExpiry, ...quoteScope } = quoteFilter;
  assert.equal(quoteExpiry[0].$or[0].expiresAt, null);
  assert.ok(quoteExpiry[0].$or[1].expiresAt.$gt instanceof Date);
  assert.deepEqual(quoteScope, {
    deletedForEveryone: { $ne: true },
    deletedFor: { $ne: owner },
    inTrash: { $ne: owner },
    $or: filter.$or,
  });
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

test("a text reply validates its source and a lost acknowledgement can be retried", async (t) => {
  const timer = require("../backend/models/ChatTimer.ts").default;
  t.mock.method(timer, "findById", () => ({ select() { return this; }, lean() { return this; }, session() {}, then(resolve) { resolve({ seconds: 86_400 }); } }));
  const sender = new mongoose.Types.ObjectId().toString();
  const receiver = new mongoose.Types.ObjectId().toString();
  const replyToId = new mongoose.Types.ObjectId().toString();
  let handler;
  let saved;
  let commits = 0;
  const sources = [];
  const originalLoad = Module._load;
  t.mock.method(Module, "_load", function (name, parent, ...args) {
    if (parent?.filename.endsWith("sendMessage.ts")) {
      if (name === "../../models/Message") return {
        init: async () => {},
        findOne: async () => saved,
        exists: (filter) => ({ session: async () => {
          sources.push(filter);
          return filter._id === replyToId ? { _id: replyToId } : null;
        } }),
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
  const payload = { receiver_id: receiver, content: "hello", clientMessageId: randomUUID(), replyToId };
  let acknowledgement;
  await handler({ ...payload, replyToId: new mongoose.Types.ObjectId().toString() }, (data) => {
    acknowledgement = data.sendMessage;
  });
  assert.equal(acknowledgement.success, false);
  assert.equal(commits, 0);
  await handler(payload, undefined);
  await handler(payload, (data) => { acknowledgement = data.sendMessage; });
  assert.equal(commits, 1);
  assert.equal(acknowledgement.success, true);
  assert.equal(acknowledgement.messageData._id, saved._id);
  assert.equal(acknowledgement.messageData.replyToId, replyToId);
  assert.equal(acknowledgement.messageData.expiresAt.getTime(), saved.expiresAt.getTime());
  assert.ok(saved.expiresAt > saved.createdAt);
  const { $and: expiry, ...source } = sources[1];
  assert.ok(expiry[0].$or[1].expiresAt.$gt instanceof Date);
  assert.deepEqual(source, {
    _id: replyToId,
    deletedForEveryone: { $ne: true },
    deletedFor: { $ne: sender },
    inTrash: { $ne: sender },
    $or: [{ sender_id: sender, receiver_id: receiver }, { sender_id: receiver, receiver_id: sender }],
  });
  assert.equal(sources.length, 2);
  await handler({ ...payload, content: "different" }, (data) => { acknowledgement = data.sendMessage; });
  assert.equal(acknowledgement.success, false);
  await handler({ ...payload, replyToId: undefined }, (data) => { acknowledgement = data.sendMessage; });
  assert.equal(acknowledgement.success, false);
  assert.equal(commits, 1);
});

test("message reactions, private pins, and reports respect message ownership and visibility", async (t) => {
  const owner = new mongoose.Types.ObjectId();
  const peer = new mongoose.Types.ObjectId();
  const id = new mongoose.Types.ObjectId().toString();
  const events = [];
  const writes = [];
  const reports = [];
  let selection;
  const message = { _id: id, sender_id: peer, receiver_id: owner, reactionRevision: 3, reactions: [{ userId: owner, emoji: "👍" }] };
  const query = { select: () => ({ lean: async () => message }) };
  const originalLoad = Module._load;
  t.mock.method(Module, "_load", function (name, parent, ...args) {
    if (parent?.filename.endsWith("MessageActions.ts")) {
      if (name === "../server") return {
        io: { to: (devices) => ({ emit: (event, payload) => events.push({ devices, event, payload }) }) },
        userSocketIds: new Map([[String(owner), new Set(["owner"])], [String(peer), new Set(["peer"])]]),
      };
      if (name === "../socket/services/chatBlocking") return { isChatBlocked: async () => false };
      if (name === "../models/Message") return {
        findOne: (filter) => { selection = filter; return query; },
        findOneAndUpdate: (filter, update, options) => { writes.push({ filter, update, options }); return query; },
      };
      if (name === "../models/MessageReport") return { findByIdAndUpdate: async (...args) => { reports.push(args); } };
    }
    return originalLoad.call(this, name, parent, ...args);
  });
  const { setMessageReaction, setMessagePin, reportMessage } = require("../backend/controllers/MessageActions.ts");
  const response = { status(code) { this.code = code; return this; }, json(body) { this.body = body; return this; } };
  const request = { params: { id }, user: { _id: String(owner) } };
  await setMessageReaction({ ...request, body: { emoji: "not allowed" } }, response);
  assert.equal(response.code, 400);
  assert.equal(writes.length, 0);
  await setMessageReaction({ ...request, body: { emoji: "👍" } }, response);
  const { $and: expiry, ...reactionTarget } = writes[0].filter;
  assert.ok(expiry[0].$or[1].expiresAt.$gt instanceof Date);
  assert.deepEqual(reactionTarget, {
    _id: id,
    $or: [{ sender_id: owner }, { receiver_id: owner }],
    deletedForEveryone: { $ne: true },
    deletedFor: { $ne: owner },
    inTrash: { $ne: owner },
  });
  const [filter, addition] = writes[0].update[0].$set.reactions.$concatArrays;
  assert.deepEqual(filter.$filter.cond, { $ne: ["$$reaction.userId", owner] });
  assert.deepEqual(addition, [{ userId: owner, emoji: "👍" }]);
  assert.deepEqual(events[0], {
    devices: ["peer", "owner"], event: "messageReactionsUpdated",
    payload: { id, reactions: [{ userId: String(owner), emoji: "👍" }], reactionRevision: 3 },
  });
  await setMessagePin({ ...request, body: { pinned: true } }, response);
  assert.deepEqual(writes[1].update, { $addToSet: { pinnedBy: owner } });
  assert.deepEqual(events[1], { devices: ["owner"], event: "messagePinUpdated", payload: { id, pinned: true } });
  await reportMessage({ ...request, body: { reason: " spam " } }, response);
  assert.deepEqual(selection.sender_id, { $ne: owner });
  assert.deepEqual(selection.receiver_id, owner);
  assert.deepEqual(reports[0][1], {
    $set: { reason: "spam" },
    $setOnInsert: { messageId: id, reporter: owner, reported: peer },
  });
  assert.equal(events.length, 2);
});
