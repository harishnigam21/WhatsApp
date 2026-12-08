import mongoose, { InferSchemaType } from "mongoose";
import { envList } from "../envConfig";
const userSchema = new mongoose.Schema(
  {
    fid: {
      type: String,
      required: true,
      unique: true,
    },
    name: {
      type: String,
      required: true,
    },
    email: {
      type: String,
      required: true,
      unique: true,
    },
    phone: {
      type: String,
      required: true,
      trim: true,
    },
    phoneCode: {
      type: String,
      required: true,
      trim: true,
    },
    fullPhone: {
      type: String,
      required: true,
      trim: true,
      index: true,
      unique: true,
    },
    pic: {
      type: String,
      default: null,
    },
    banner: {
      type: String,
      default: null,
    },
    bio: {
      type: String,
      default: `Hey, I am using ${envList.ROOT || "WhatsApp"}.`,
    },
    lastSeen: {
      type: Date,
      default: Date.now,
    },
    refreshToken: {
      type: String,
      select: false,
      default: "Newly Registered User",
    },
  },
  { timestamps: true },
);
export type IUser = InferSchemaType<typeof userSchema>;
userSchema.index({ phone: 1, phoneCode: 1 }, { unique: true });
export default mongoose.model("users", userSchema);
