import mongoose, { Schema } from "mongoose";

const schema = new Schema({
  _id: { type: String, required: true },
  owner: { type: String, required: true },
  recipient: { type: String, required: true },
  status: { type: String, enum: ["pending", "cancelled", "sent"], required: true },
  cleanupAt: Date,
  finalSweepAt: { type: Date, required: true },
  expiresAt: Date,
  messageId: Schema.Types.ObjectId,
  issuedIds: [String],
});

schema.index({ cleanupAt: 1 });
schema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
export default mongoose.model("AttachmentUpload", schema);
