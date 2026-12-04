"use strict";

const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const Module = require("node:module");
const { test } = require("node:test");
require("./support.cjs");
const mongoose = require("../backend/node_modules/mongoose");

test("cancelled upload batches cannot publish and cleanup never claims sent batches", async (t) => {
  const timer = require("../backend/models/ChatTimer.ts").default;
  t.mock.method(timer, "findById", () => ({ select() { return this; }, lean() { return this; }, session() {}, then(resolve) { resolve({ seconds: 86_400 }); } }));
  const owner = new mongoose.Types.ObjectId().toString();
  const recipient = new mongoose.Types.ObjectId().toString();
  const batchId = randomUUID();
  const publicId = randomUUID();
  const tag = `attachment_${owner}_${batchId}`;
  const key = `${owner}:${batchId}`;
  const file = {
    public_id: `${process.env.ROOT}/messages/${owner}/${recipient}/attachments/${publicId}`,
    resource_type: "image", name: "one.png", type: "image/png", message: "",
  };
  const record = { _id: key, owner, recipient, status: "pending", issuedIds: [publicId], finalSweepAt: new Date(Date.now() + 60_000) };
  const calls = { messages: 0, conversations: 0, offline: 0, cleanup: [] };
  let saved;
  const found = (value) => ({ select: () => found(value), lean: async () => value });
  let finalizeAsset;
  const assetWait = new Promise((resolve) => { finalizeAsset = resolve; });
  let checkStarted;
  const assetStarted = new Promise((resolve) => { checkStarted = resolve; });
  let claimed = false;
  const load = Module._load;
  t.mock.method(Module, "_load", function (name, parent, ...args) {
    if (parent?.filename.endsWith("fileUpload.ts") || parent?.filename.endsWith("attachmentUploads.ts")) {
      if (name === "../../models/AttachmentUpload") return {
        findOne: ({ _id }) => found(_id === key ? { ...record } : null),
        findById: (id) => found(id === key ? { ...record } : null),
        findOneAndUpdate: (filter, update) => {
          if (filter.cleanupAt) {
            assert.deepEqual(filter.status, { $in: ["pending", "cancelled"] });
            if (claimed || record.status === "sent") return found(null);
            claimed = true;
          } else if (record.status !== filter.status || record.owner !== filter.owner || record._id !== filter._id) {
            return found(null);
          }
          Object.assign(record, update.$set);
          return found({ ...record });
        },
        updateOne: async (filter, update) => {
          if (record.status !== filter.status) return { modifiedCount: 0 };
          Object.assign(record, update.$set);
          return { modifiedCount: 1 };
        },
      };
      if (name === "../../utils/cloudinary") return { api: {
        resource: async () => {
          checkStarted();
          return assetWait;
        },
        delete_resources_by_tag: async (value, options) => { calls.cleanup.push([value, options.resource_type]); },
      } };
      if (name === "../../models/Message") return {
        create: async ([message]) => {
          calls.messages++;
          saved = { ...message, createdAt: new Date() };
          return [{ toObject: () => saved }];
        },
        findOne: ({ _id }) => found(saved?._id === _id ? saved : null),
      };
      if (name === "../../models/Conversation") return { updateOne: async () => { calls.conversations++; } };
      if (name === "../../models/NotDelivered") return { create: async () => { calls.offline++; } };
      if (name === "../services/chatBlocking") return { isChatBlocked: async () => false };
    }
    return load.call(this, name, parent, ...args);
  });
  t.mock.method(mongoose.connection, "transaction", (work) => work({}));
  const { registerFileUploadHandlers } = require("../backend/socket/handlers/fileUpload.ts");
  const { cancelAttachmentUpload, cleanAttachmentUploads } = require("../backend/socket/services/attachmentUploads.ts");
  const handlers = new Map();
  registerFileUploadHandlers({}, { data: { userId: owner }, on: handlers.set.bind(handlers) });
  let response;
  const sending = handlers.get("upload-file")({ batchId, files: [file] }, (_, result) => { response = result; });
  await assetStarted;
  assert.equal(await cancelAttachmentUpload(recipient, batchId), "cancelled");
  assert.equal(record.status, "pending");
  assert.equal(await cancelAttachmentUpload(owner, batchId), "cancelled");
  finalizeAsset({ public_id: file.public_id, secure_url: "https://example.test/one.png", bytes: 10, tags: [tag] });
  await sending;
  assert.equal(response.success, false);
  assert.deepEqual([calls.messages, calls.conversations, calls.offline], [0, 0, 0]);
  await cleanAttachmentUploads();
  assert.deepEqual(calls.cleanup, ["image", "video", "raw"].map((type) => [tag, type]));
  assert.equal(record.cleanupAt, record.finalSweepAt);

  record.status = "pending";
  const payload = { batchId, files: [file], content: "caption" };
  await handlers.get("upload-file")(payload, (_, value) => { response = value; });
  assert.equal(response.success, true);
  assert.equal(response.messageData.content, "caption");
  assert.equal(response.messageData.attachments.length, 1);
  assert.ok(response.messageData.expiresAt > response.messageData.createdAt);
  const sentId = response.messageData._id;
  await handlers.get("upload-file")(payload, (_, value) => { response = value; });
  assert.equal(response.messageData._id, sentId);
  assert.deepEqual([calls.messages, calls.conversations, calls.offline], [1, 1, 1]);
  claimed = false;
  assert.equal(await cancelAttachmentUpload(owner, batchId), "sent");
  await cleanAttachmentUploads();
  assert.equal(calls.cleanup.length, 3);
});

test("cancelling the browser request releases the upload even before credentials return", async (t) => {
  const load = Module._load;
  let lateAck;
  t.mock.method(Module, "_load", function (name, parent, ...args) {
    if (name === "@/redux/socketMiddleware" && parent?.filename.endsWith("AttachmentUpload.ts")) {
      return { socket: { connected: true, timeout: () => ({ emit: (_event, _payload, callback) => { lateAck = callback; } }) } };
    }
    return load.call(this, name, parent, ...args);
  });
  const { attachmentAck } = require("../frontend/src/services/AttachmentUpload.ts");
  const controller = new AbortController();
  const request = attachmentAck("request-file-payload", {}, 15_000, controller.signal);
  controller.abort();
  await assert.rejects(request, { name: "AbortError" });
  lateAck(null, null, { success: true });
  const retry = attachmentAck("upload-file", {}, 5000);
  lateAck(null, null, { success: true, messageData: { _id: "new" } });
  assert.equal((await retry).messageData._id, "new");
});
