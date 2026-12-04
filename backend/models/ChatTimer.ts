import mongoose, { Schema } from "mongoose";

export default mongoose.model("ChatTimer", new Schema({
  _id: { type: String, required: true },
  seconds: { type: Number, required: true, enum: [0, 86_400, 604_800, 7_776_000] },
}, { timestamps: true }));
