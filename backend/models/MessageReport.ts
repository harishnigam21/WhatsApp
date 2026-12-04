import mongoose, { Schema } from "mongoose";

const schema = new Schema({
  _id: { type: String, required: true },
  messageId: { type: Schema.Types.ObjectId, required: true, index: true },
  reporter: { type: Schema.Types.ObjectId, required: true },
  reported: { type: Schema.Types.ObjectId, required: true },
  reason: { type: String, required: true, maxlength: 500 },
}, { timestamps: true });

export default mongoose.model("MessageReport", schema);
