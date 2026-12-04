import type { Server, Socket } from "socket.io";
import crypto from "node:crypto";
import mongoose from "mongoose";
import cloudinary from "../../utils/cloudinary";
import AttachmentUpload from "../../models/AttachmentUpload";
import Message, { type IMessage } from "../../models/Message";
import Conversation from "../../models/Conversation";
import NotDelivered from "../../models/NotDelivered";
import { userSocketIds } from "../services/userSocketIds";
import { messageSenderProfile } from "../services/messageSenderProfile";
import { syncSentMessage } from "../services/syncSentMessage";
import { isChatBlocked } from "../services/chatBlocking";
import { replySourceFilter } from "../services/replySourceFilter";
import { onOnlineChangeStatus } from "../services/onOnlineChangeStatus";
import { uploadIdPattern, uploadKey, uploadLifetime, uploadRecordExpiry, uploadResourceTypes, uploadTag } from "../services/attachmentUploads";
import { messageExpiry, visibleAt } from "../services/messageExpiry";

const objectId = /^[a-f0-9]{24}$/i;
const maxFiles = 30;
type ResourceType = typeof uploadResourceTypes[number];
type FilePayload = {
  public_id: string;
  resource_type: ResourceType;
  name: string;
  type: string;
  message: string;
};
type VerifiedFile = FilePayload & { url: string; thumbnail: string | null; format?: string; created_at?: Date; size: number };

const uploadFolder = (owner: string, recipient: string) => `${process.env.ROOT}/messages/${owner}/${recipient}/attachments`;

function attachmentMessage(message: Pick<IMessage, "content" | "seen" | "createdAt" | "replyToId" | "expiresAt"> & {
  _id: mongoose.Types.ObjectId; attachments: unknown[];
}, owner: string, recipient: string) {
  return {
    _id: String(message._id), sender_id: owner, receiver_id: recipient,
    content: message.content, seen: message.seen, createdAt: message.createdAt, expiresAt: message.expiresAt,
    attachments: message.attachments, starred: false,
    ...(message.replyToId && { replyToId: String(message.replyToId) }),
  };
}

export function registerFileUploadHandlers(io: Server, socket: Socket) {
  const owner = socket.data.userId as string;
  if (!owner) throw new Error("Unauthenticated socket connection");

  socket.on("request-file-payload", async (payload, respond) => {
    if (typeof respond !== "function") return;
    const { batchId, receiver, size } = payload ?? {};
    const maxSize = Number(process.env.ATTACHMENT_SIZE) || 10_485_760;
    if (typeof batchId !== "string" || !uploadIdPattern.test(batchId) ||
      typeof receiver !== "string" || !objectId.test(receiver) ||
      !Number.isSafeInteger(size) || size <= 0 || size > maxSize) {
      return respond(null, { success: false, message: "Invalid attachment upload." });
    }
    try {
      const recipient = receiver.toLowerCase();
      if (await isChatBlocked(owner, recipient)) return respond(null, { success: false, message: "Attachment could not be sent." });
      const key = uploadKey(owner, batchId);
      const finalSweepAt = new Date(Date.now() + uploadLifetime);
      const publicId = crypto.randomUUID();
      await AttachmentUpload.updateOne({ _id: key }, {
        $setOnInsert: { owner, recipient, status: "pending", finalSweepAt, cleanupAt: finalSweepAt },
      }, { upsert: true });
      const pending = await AttachmentUpload.findOneAndUpdate({
        _id: key, owner, recipient, status: "pending", [`issuedIds.${maxFiles - 1}`]: { $exists: false },
      }, {
        $set: { finalSweepAt, cleanupAt: finalSweepAt },
        $push: { issuedIds: publicId },
      });
      if (!pending) return respond(null, { success: false, message: "This upload is closed." });
      const tags = uploadTag(owner, batchId);
      const folder = uploadFolder(owner, recipient);
      const timestamp = Math.floor(Date.now() / 1000);
      const evalString = `if (resource_info.bytes > ${maxSize}) { throw "File size limit exceeded"; }`;
      const signature = cloudinary.utils.api_sign_request({
        timestamp, folder, public_id: publicId, tags, eval: evalString, overwrite: false,
      }, process.env.CLOUDINARY_API_SECRET!);
      return respond(null, {
        success: true, signature, timestamp, folder, publicId, tags, eval: evalString,
        apiKey: process.env.CLOUDINARY_API_KEY, cloudName: process.env.CLOUDINARY_CLOUD_NAME,
      });
    } catch (error) {
      console.error("Could not prepare attachment upload:", error);
      return respond(null, { success: false, message: "Could not prepare the upload." });
    }
  });

  socket.on("upload-file", async (payload, respond) => {
    if (typeof respond !== "function") return;
    const { batchId, files, content, replyToId } = payload ?? {};
    if (typeof batchId !== "string" || !uploadIdPattern.test(batchId) ||
      !Array.isArray(files) || !files.length || files.length > maxFiles ||
      (content !== undefined && (typeof content !== "string" || content.length > 5000)) ||
      (replyToId !== undefined && (typeof replyToId !== "string" || !objectId.test(replyToId)))) {
      return respond(null, { success: false, message: "Invalid attachment batch." });
    }
    try {
      const key = uploadKey(owner, batchId);
      const upload = await AttachmentUpload.findOne({ _id: key, owner }).lean();
      if (!upload || upload.status === "cancelled") {
        return respond(null, { success: false, message: "This upload was cancelled." });
      }
      const { recipient } = upload;
      const readMessage = (id: mongoose.Types.ObjectId | null | undefined) => id ? Message.findOne({ _id: id, sender_id: owner,
        deletedForEveryone: { $ne: true }, deletedFor: { $ne: owner }, inTrash: { $ne: owner }, ...visibleAt() }).lean() : null;
      if (upload.status === "sent") {
        const existing = await readMessage(upload.messageId);
        return respond(null, { success: true, messageData: existing ? attachmentMessage(existing, owner, recipient) : undefined });
      }
      if (await isChatBlocked(owner, recipient)) return respond(null, { success: false, message: "Attachment could not be sent." });
      if (files.length !== upload.issuedIds.length) return respond(null, { success: false, message: "The attachment batch is incomplete." });
      const prefix = `${uploadFolder(owner, recipient)}/`;
      const tag = uploadTag(owner, batchId);
      const maxSize = Number(process.env.ATTACHMENT_SIZE) || 10_485_760;
      const fileIds = new Set<string>();
      const attachments: VerifiedFile[] = [];
      for (const value of files) {
        const file = value as FilePayload | undefined;
        const issuedId = typeof file?.public_id === "string" && file.public_id.startsWith(prefix)
          ? file.public_id.slice(prefix.length).split(".")[0] : "";
        if (!file || !upload.issuedIds.includes(issuedId) ||
          !uploadResourceTypes.includes(file.resource_type) || fileIds.has(issuedId) ||
          typeof file.type !== "string" || file.type.length > 255 ||
          typeof file.name !== "string" || !file.name || file.name.length > 255 ||
          typeof file.message !== "string" || file.message.length > 5000) {
          return respond(null, { success: false, message: "Invalid uploaded file." });
        }
        fileIds.add(issuedId);
        const asset = await cloudinary.api.resource(file.public_id, { resource_type: file.resource_type, type: "upload", tags: true });
        if (!asset.tags?.includes(tag) || asset.public_id !== file.public_id ||
          typeof asset.secure_url !== "string" || !Number.isFinite(asset.bytes) || asset.bytes <= 0 || asset.bytes > maxSize) {
          return respond(null, { success: false, message: "Uploaded file could not be verified." });
        }
        attachments.push({
          url: asset.secure_url,
          thumbnail: file.resource_type === "image" ? asset.secure_url.replace("/upload/", "/upload/e_blur:1000,q_10,w_200/") : null,
          public_id: asset.public_id,
          type: file.type,
          resource_type: file.resource_type,
          format: typeof asset.format === "string" ? asset.format : undefined,
          name: file.name,
          created_at: typeof asset.created_at === "string" ? new Date(asset.created_at) : undefined,
          size: asset.bytes,
          message: file.message,
        });
      }

      const online = Boolean(userSocketIds.get(recipient)?.size);
      const seen = owner === recipient ? "seen" : online ? "semiseen" : "unseen";
      const messageId = new mongoose.Types.ObjectId();
      const message = await mongoose.connection.transaction(async (session) => {
        const claim = await AttachmentUpload.updateOne({ _id: key, owner, status: "pending", issuedIds: upload.issuedIds }, {
          $set: { status: "sent", messageId, expiresAt: uploadRecordExpiry() },
          $unset: { cleanupAt: "" },
        }, { session });
        if (!claim.modifiedCount) return null;
        if (replyToId && !(await Message.exists(replySourceFilter(replyToId, owner, recipient)).session(session))) {
          throw new Error("The message you replied to is no longer available.");
        }
        const [created] = await Message.create([{
          _id: messageId, sender_id: owner, receiver_id: recipient, attachments,
          content: content?.trim() || null, replyToId, seen,
          expiresAt: await messageExpiry(owner, recipient, session),
        }], { session });
        const participants = [owner, recipient].sort().map((id) => new mongoose.Types.ObjectId(id));
        await Conversation.updateOne({ participants }, {
          $set: { [`lastMessage.${owner}`]: messageId, [`lastMessage.${recipient}`]: messageId },
          $setOnInsert: { participants },
          $pull: { hiddenFor: { $in: participants } },
          ...(owner !== recipient && { $addToSet: { [`unreadCounts.${recipient}`]: messageId } }),
        }, { session, upsert: true, setDefaultsOnInsert: false });
        if (seen === "unseen") {
          await NotDelivered.create([{ sender_id: owner, receiver_id: recipient, message_id: messageId }], { session });
        }
        return created.toObject();
      });
      if (!message) {
        const settled = await AttachmentUpload.findById(key).lean();
        if (settled?.status !== "sent") return respond(null, { success: false, message: "This upload was cancelled." });
        const existing = await readMessage(settled.messageId);
        return respond(null, { success: true, messageData: existing ? attachmentMessage(existing, owner, recipient) : undefined });
      }

      const messageData = attachmentMessage(message, owner, recipient);
      respond(null, { success: true, messageData });
      syncSentMessage(io, socket, messageData);
      if (owner !== recipient && userSocketIds.get(recipient)?.size) {
        void messageSenderProfile(owner, recipient).then(async (senderDetail) => {
          const devices = userSocketIds.get(recipient);
          if (devices?.size) io.to([...devices]).emit("newAttachment", { messageData, senderDetail });
          if (seen === "unseen") await onOnlineChangeStatus(recipient, io);
        }).catch(() => console.error("Attachment notification failed"));
      }
    } catch (error) {
      console.error("Attachment message could not be finalized:", error);
      return respond(null, { success: false, message: "Could not send attachments." });
    }
  });
}
