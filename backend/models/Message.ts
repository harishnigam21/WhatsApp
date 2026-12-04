import mongoose, { InferSchemaType } from "mongoose";
const messageSchema = new mongoose.Schema(
  {
    sender_id: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "users",
      required: true,
    },
    receiver_id: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "users",
      required: true,
    },
    content: {
      type: String,
    },
    attachments: [
      {
        url: {
          type: String,
        },
        thumbnail: {
          type: String,
        },
        public_id: {
          type: String,
        },
        type: {
          type: String,
        },
        resource_type: {
          type: String,
        },
        format: {
          type: String,
        },
        name: {
          type: String,
        },
        created_at: {
          type: Date,
        },
        size: { type: Number },
        tags: [{ type: String }],
        message: { type: String },
      },
    ],
    clientMessageId: String,
    expiresAt: Date,
    expiryHiddenAt: Date,
    expiryRetryAt: Date,
    expiryCleanedAt: Date,
    forwarded: { type: Boolean, default: false },
    forwardBatchHash: { type: String, select: false },
    replyToId: { type: mongoose.Schema.Types.ObjectId, ref: "messages" },
    reactions: [{
      _id: false,
      userId: { type: mongoose.Schema.Types.ObjectId, required: true },
      emoji: { type: String, required: true },
    }],
    reactionRevision: { type: Number, default: 0 },
    pinnedBy: [{ type: mongoose.Schema.Types.ObjectId, ref: "users" }],
    seen: {
      type: String,
      default: "unseen",
      enum: ["seen", "unseen", "semiseen"],
    },
    deletedFor: [
      {
        type: mongoose.Schema.Types.ObjectId,
        ref: "users",
      },
    ],
    inTrash: [
      {
        type: mongoose.Schema.Types.ObjectId,
        ref: "users",
      },
    ],
    deletedForEveryone: {
      type: Boolean,
      default: false,
    },
    starred: [
      { type: mongoose.Schema.Types.ObjectId, ref: "users", required: true },
    ],
  },
  { timestamps: true },
);
export type IMessage = InferSchemaType<typeof messageSchema>;
messageSchema.index({ createdAt: 1 });
messageSchema.index({ expiresAt: 1, expiryCleanedAt: 1 });
messageSchema.index({ expiryCleanedAt: 1 }, { expireAfterSeconds: 30 * 24 * 3600 });
messageSchema.index({ "attachments.public_id": 1 });
messageSchema.index({ sender_id: 1, receiver_id: 1, createdAt: -1, _id: -1 });
messageSchema.index({ starred: 1, createdAt: -1, _id: -1 });
messageSchema.index({ sender_id: 1, clientMessageId: 1 }, {
  unique: true, partialFilterExpression: { clientMessageId: { $type: "string" } },
});
export default mongoose.model("messages", messageSchema);
