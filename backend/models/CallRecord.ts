import mongoose, { Schema } from "mongoose";
import { callRecordStatuses, callEndReasons } from "../types/call.types";

const callRecordSchema = new Schema(
  {
    callId: { type: String, required: true },
    callerId: { type: Schema.Types.ObjectId, ref: "users", required: true },
    receiverId: { type: Schema.Types.ObjectId, ref: "users", required: true },
    type: { type: String, enum: ["audio", "video"], required: true },
    status: { type: String, enum: callRecordStatuses, required: true },
    initiatedAt: { type: Date, required: true },
    answeredAt: { type: Date, default: null },
    connectedAt: { type: Date, default: null },
    endedAt: { type: Date, default: null },
    durationSeconds: { type: Number, min: 0, default: 0 },
    endedBy: { type: Schema.Types.ObjectId, ref: "users", default: null },
    endReason: { type: String, enum: callEndReasons, default: null },
    deletedFor: { type: [{ type: Schema.Types.ObjectId, ref: "users" }], default: [] },
  },
  { timestamps: true, bufferCommands: false, autoIndex: false, autoCreate: false },
);

callRecordSchema.index({ callId: 1 }, { unique: true });
callRecordSchema.index({ callerId: 1, initiatedAt: -1, _id: -1 });
callRecordSchema.index({ receiverId: 1, initiatedAt: -1, _id: -1 });

export default mongoose.model("CallRecord", callRecordSchema);
