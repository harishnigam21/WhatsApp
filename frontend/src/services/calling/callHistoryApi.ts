import { refreshAccessToken, requestAuthenticatedApi } from "@/utils/authenticatedApi";

export type HistoryFilter = "all" | "missed" | "incoming" | "outgoing";
export type HistoryStatus = "completed" | "missed" | "rejected" | "cancelled" | "failed";
export interface HistoryItem {
  _id: string;
  callId: string;
  otherParticipant: { _id: string; name: string | null; pic: string | null };
  direction: "incoming" | "outgoing";
  type: "audio" | "video";
  status: HistoryStatus;
  initiatedAt: string;
  answeredAt: string | null;
  connectedAt: string | null;
  endedAt: string | null;
  durationSeconds: number;
  endReason: string | null;
}

export const isHistoryCallId = (id: unknown): id is string =>
  typeof id === "string" && /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(id);

export function isHistoryItem(value: unknown): value is HistoryItem {
  if (!value || typeof value !== "object") return false;
  const item = value as HistoryItem;
  const isId = (id: unknown) => typeof id === "string" && /^[a-f0-9]{24}$/i.test(id);
  const isDate = (date: unknown) => typeof date === "string" && Number.isFinite(Date.parse(date));
  const nullableText = (text: unknown) => text === null || typeof text === "string";
  return isHistoryCallId(item.callId) && isId(item._id) && isId(item.otherParticipant?._id) &&
    nullableText(item.otherParticipant.name) && nullableText(item.otherParticipant.pic) &&
    (item.direction === "incoming" || item.direction === "outgoing") &&
    (item.type === "audio" || item.type === "video") &&
    ["completed", "missed", "rejected", "cancelled", "failed"].includes(item.status) &&
    isDate(item.initiatedAt) &&
    [item.answeredAt, item.connectedAt, item.endedAt].every((date) => date === null || isDate(date)) &&
    Number.isFinite(item.durationSeconds) && item.durationSeconds >= 0 && nullableText(item.endReason);
}

export interface HistoryPage {
  data: HistoryItem[];
  hasMore: boolean;
  nextCursor: string | null;
}

export class HistoryApiError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

const path = "api/call/history";

async function request(suffix: string, method: "GET" | "DELETE", signal: AbortSignal) {
  const send = () => requestAuthenticatedApi(path + suffix, { method, signal, cache: "no-store" });
  let response = await send();
  if (response.status === 401) {
    signal.throwIfAborted();
    const refreshed = await refreshAccessToken(signal);
    if (!refreshed.ok) {
      const denied = refreshed.status === 401 || refreshed.status === 403;
      throw new HistoryApiError(denied ? "Your session expired. Sign in again." : "Could not refresh your session.",
        denied ? 401 : refreshed.status);
    }
    signal.throwIfAborted();
    response = await send();
  }
  const body = await response.json();
  if (!response.ok || body?.success !== true) {
    const message = typeof body?.message === "string" ? body.message
      : typeof body?.error === "string" ? body.error : "Call history request failed.";
    throw new HistoryApiError(message, response.status);
  }
  return body;
}

export async function fetchCallHistory(filter: HistoryFilter, cursor: string | null, signal: AbortSignal): Promise<HistoryPage> {
  const query = new URLSearchParams();
  if (filter === "missed") {
    query.set("direction", "incoming");
    query.set("status", "missed");
  } else if (filter !== "all") query.set("direction", filter);
  if (cursor) query.set("cursor", cursor);
  const body = await request(query.size ? `?${query}` : "", "GET", signal);
  if (!Array.isArray(body.data) || !body.data.every(isHistoryItem) || typeof body.hasMore !== "boolean" ||
    (body.hasMore ? typeof body.nextCursor !== "string" || !body.nextCursor : body.nextCursor !== null)) {
    throw new Error("Invalid call history response.");
  }
  return { data: body.data, hasMore: body.hasMore, nextCursor: body.nextCursor };
}

export async function fetchCallDetails(callId: string, signal: AbortSignal): Promise<HistoryItem> {
  const body = await request(`/${encodeURIComponent(callId)}`, "GET", signal);
  if (!isHistoryItem(body.data) || body.data.callId !== callId) throw new Error("Invalid call details response.");
  return body.data;
}

export async function deleteCallHistoryItem(callId: string, signal: AbortSignal) {
  await request(`/${encodeURIComponent(callId)}`, "DELETE", signal);
}
