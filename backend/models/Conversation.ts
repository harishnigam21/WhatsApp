import mongoose, { Schema } from "mongoose";

const conversationSchema = new Schema(
  {
    participants: [
      {
        type: Schema.Types.ObjectId,
        ref: "users",
        required: true,
      },
    ],
    hiddenFor: [Schema.Types.ObjectId],
    invitedBy: { type: Schema.Types.ObjectId, ref: "users" },
    lastMessage: {
      type: Map,
      of: Schema.Types.ObjectId,
      ref: "messages",
      default: {},
    },
    unreadCounts: {
      type: Map,
      of: [Schema.Types.ObjectId],
      ref: "messages",
      default: {},
    },
  },
  { timestamps: true },
);

conversationSchema.index({ participants: 1, updatedAt: -1 });
export default mongoose.model("Conversation", conversationSchema);
