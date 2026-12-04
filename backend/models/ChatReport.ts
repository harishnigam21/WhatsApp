import mongoose, { Schema } from "mongoose";

const schema = new Schema({
  _id: { type: String, required: true },
  reporter: { type: Schema.Types.ObjectId, required: true },
  reported: { type: Schema.Types.ObjectId, required: true },
  reason: { type: String, required: true, maxlength: 500 },
  state: { type: String, enum: ["pending", "resolved", "dismissed"], default: "pending" },
  revision: { type: Number, default: 0 },
  reviews: {
    type: [{
      _id: false,
      reviewer: { type: Schema.Types.ObjectId, required: true },
      decision: { type: String, enum: ["resolved", "dismissed"], required: true },
      note: { type: String, required: true, maxlength: 500 },
      reviewedAt: { type: Date, required: true },
      reportRevision: { type: Number, required: true },
      reportReason: { type: String, required: true, maxlength: 500 },
    }],
    default: [],
    select: false,
  },
}, { timestamps: true });

schema.index({ state: 1, createdAt: -1, _id: -1 });
export default mongoose.model("ChatReport", schema);
