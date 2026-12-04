import type { Response } from "express";
import mongoose from "mongoose";
import ChatReport from "../models/ChatReport";
import User from "../models/User";
import type { AuthRequest } from "../types/AuthRequest";
import { getServerError } from "../utils/serverError";

const reportId = /^[a-f0-9]{24}:[a-f0-9]{24}$/;
const states = ["pending", "resolved", "dismissed"];
const pageSize = 25;
const pending = { $or: [{ state: "pending" as const }, { state: null }] };

function readCursor(value: unknown) {
  if (typeof value !== "string" || value.length > 140 || !/^[a-zA-Z0-9_-]+$/.test(value)) return null;
  const parts = Buffer.from(value, "base64url").toString().split("|");
  if (parts.length !== 2) return null;
  const [time, id] = parts;
  const date = new Date(time);
  return reportId.test(id) && Number.isFinite(date.getTime()) ? { date, id } : null;
}

function participantLookup(field: "reporter" | "reported") {
  return { $lookup: {
    from: User.collection.name,
    localField: field,
    foreignField: "_id",
    as: `${field}User`,
    pipeline: [{ $project: { _id: 0, name: 1 } }],
  } };
}

export async function listContactReports(req: AuthRequest, res: Response) {
  const { state = "pending", cursor: rawCursor } = req.query;
  const cursor = rawCursor === undefined ? null : readCursor(rawCursor);
  if (typeof state !== "string" || !states.includes(state) || (rawCursor !== undefined && !cursor)) {
    return res.status(400).json({ message: "Invalid moderation filter or cursor." });
  }
  try {
    const reports = await ChatReport.aggregate([
      { $match: { $and: [
        state === "pending" ? pending : { state },
        ...(cursor ? [{ $or: [{ createdAt: { $lt: cursor.date } }, { createdAt: cursor.date, _id: { $lt: cursor.id } }] }] : []),
      ] } },
      { $sort: { createdAt: -1, _id: -1 } },
      { $limit: pageSize + 1 },
      participantLookup("reporter"),
      participantLookup("reported"),
      { $project: {
        createdAt: 1, updatedAt: 1, reason: 1, reporter: 1, reported: 1,
        reporterName: { $ifNull: [{ $arrayElemAt: ["$reporterUser.name", 0] }, "Unknown account"] },
        reportedName: { $ifNull: [{ $arrayElemAt: ["$reportedUser.name", 0] }, "Unknown account"] },
        state: { $ifNull: ["$state", "pending"] },
        revision: { $ifNull: ["$revision", 0] },
        lastReview: { $arrayElemAt: ["$reviews", -1] },
      } },
    ]);
    const items = reports.slice(0, pageSize);
    const last = items.at(-1);
    const next = reports.length > pageSize && last
      ? Buffer.from(`${last.createdAt.toISOString()}|${last._id}`).toString("base64url") : null;
    return res.json({ items, next });
  } catch (error) {
    return getServerError(res, error, "listContactReports");
  }
}

export async function reviewContactReport(req: AuthRequest, res: Response) {
  const { id } = req.params;
  const { decision, revision } = req.body ?? {};
  const note = typeof req.body?.note === "string" ? req.body.note.trim() : "";
  if (typeof id !== "string" || !reportId.test(id) ||
    (decision !== "resolved" && decision !== "dismissed") ||
    !Number.isSafeInteger(revision) || revision < 0 || !note || note.length > 500) {
    return res.status(400).json({ message: "Invalid review. Add a note of up to 500 characters." });
  }
  try {
    const reviewedAt = new Date();
    const review = {
      reviewer: new mongoose.Types.ObjectId(req.user!._id),
      decision, note, reviewedAt, reportRevision: revision,
    };
    const updated = await ChatReport.findOneAndUpdate({
      _id: id,
      $and: [pending, revision === 0 ? { $or: [{ revision: 0 }, { revision: null }] } : { revision }],
    }, [{
      $set: {
        state: decision,
        revision: { $add: [{ $ifNull: ["$revision", 0] }, 1] },
        reviews: { $concatArrays: [{ $ifNull: ["$reviews", []] }, [{ ...review, note: { $literal: note }, reportReason: "$reason" }]] },
      },
    }], { returnDocument: "after", updatePipeline: true }).select("state revision").lean();
    if (!updated) return res.status(409).json({ message: "This report changed. Refresh it before reviewing." });
    return res.json({ state: updated.state, revision: updated.revision, lastReview: review });
  } catch (error) {
    return getServerError(res, error, "reviewContactReport");
  }
}
