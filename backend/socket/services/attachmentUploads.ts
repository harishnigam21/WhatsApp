import AttachmentUpload from "../../models/AttachmentUpload";
import cloudinary from "../../utils/cloudinary";

export const uploadIdPattern = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;
export const uploadLifetime = 70 * 60_000;
export const uploadResourceTypes = ["image", "video", "raw"] as const;
export const uploadKey = (owner: string, batchId: string) => `${owner}:${batchId}`;
export const uploadTag = (owner: string, batchId: string) => `attachment_${owner}_${batchId}`;
export const uploadRecordExpiry = () => new Date(Date.now() + 24 * 60 * 60_000);

export async function cancelAttachmentUpload(owner: string, batchId: string) {
  const key = uploadKey(owner, batchId);
  const upload = await AttachmentUpload.findOneAndUpdate(
    { _id: key, owner, status: "pending" },
    { $set: { status: "cancelled", cleanupAt: new Date() } },
    { returnDocument: "after" },
  ).lean();
  return upload?.status ?? (await AttachmentUpload.findById(key).select("status").lean())?.status ?? "cancelled";
}

export async function cleanAttachmentUploads() {
  const now = new Date();
  // Move each deadline before calling Cloudinary so concurrent servers avoid claiming the same batch.
  for (let index = 0; index < 10; index++) {
    const upload = await AttachmentUpload.findOneAndUpdate(
      { cleanupAt: { $lte: now }, status: { $in: ["pending", "cancelled"] } },
      { $set: { status: "cancelled", cleanupAt: new Date(now.getTime() + 2 * 60_000) } },
      { sort: { cleanupAt: 1 }, returnDocument: "after" },
    ).lean();
    if (!upload) break;
    try {
      const batchId = upload._id.slice(upload.owner.length + 1);
      const results = await Promise.allSettled(uploadResourceTypes.map((resource_type) =>
        cloudinary.api.delete_resources_by_tag(uploadTag(upload.owner, batchId), { resource_type, invalidate: true })));
      if (results.some(({ status }) => status === "rejected")) continue;
      // An already accepted upload can finish after the browser aborts. Sweep again after signatures expire.
      const finalSweep = upload.finalSweepAt <= now;
      await AttachmentUpload.updateOne({ _id: upload._id, status: "cancelled" }, finalSweep
        ? { $unset: { cleanupAt: "" }, $set: { expiresAt: uploadRecordExpiry() } }
        : { $set: { cleanupAt: upload.finalSweepAt } });
    } catch {
      // Leave the retry deadline in place when the provider is unavailable.
    }
  }
}
