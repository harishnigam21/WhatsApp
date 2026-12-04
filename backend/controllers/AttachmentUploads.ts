import type { Response } from "express";
import type { AuthRequest } from "../types/AuthRequest";
import { cancelAttachmentUpload, uploadIdPattern } from "../socket/services/attachmentUploads";
import { getServerError } from "../utils/serverError";

export async function cancelUpload(req: AuthRequest, res: Response) {
  const { id } = req.params;
  if (typeof id !== "string" || !uploadIdPattern.test(id)) {
    return res.status(400).json({ message: "Invalid upload." });
  }
  try {
    return res.json({ status: await cancelAttachmentUpload(String(req.user!._id), id) });
  } catch (error) {
    return getServerError(res, error, "cancelUpload");
  }
}
