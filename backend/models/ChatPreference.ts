import mongoose, { Schema } from "mongoose";

const schema = new Schema({
  _id: { type: String, required: true },
  owner: { type: Schema.Types.ObjectId, required: true, index: true },
  contactId: { type: Schema.Types.ObjectId, required: true },
  archived: { type: Boolean, default: false },
  pinned: { type: Boolean, default: false },
  markedUnread: { type: Boolean, default: false },
  muted: { type: Boolean, default: false },
  favorite: { type: Boolean, default: false },
  restricted: { type: Boolean, default: false },
  blocked: { type: Boolean, default: false },
  theme: { type: String, enum: ["default", "slate", "plum"], default: "default" },
  list: { type: String, default: "" },
});

export default mongoose.model("ChatPreference", schema);
