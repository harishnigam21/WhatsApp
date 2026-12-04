import { useEffect, useState } from "react";
import { useAppDispatch, useAppSelector } from "@/redux/Store";
import { pruneExpiredMessages } from "@/redux/slices/ChatSlice";

export function useMessageExpiry() {
  const dispatch = useAppDispatch();
  const messages = useAppSelector((state) => state.chat.selectedContact?.messages);
  const chats = useAppSelector((state) => state.chat.activeContacts);
  useEffect(() => {
    const dates = [
      ...chats.map(({ lastMessage }) => lastMessage.expiresAt),
      ...(messages ?? []).flatMap(({ expiresAt, replyPreview }) => [expiresAt, replyPreview?.expiresAt]),
    ];
    const next = dates.reduce((earliest, date) => {
      const time = date ? Date.parse(date) : NaN;
      return Number.isFinite(time) ? Math.min(earliest, time) : earliest;
    }, Infinity);
    if (!Number.isFinite(next)) return;
    const prune = () => {
      if (Date.now() >= next) dispatch(pruneExpiredMessages({ now: Date.now() }));
    };
    let timeout: number;
    const schedule = () => {
      const remaining = next - Date.now();
      if (remaining <= 0) prune();
      else timeout = window.setTimeout(schedule, Math.min(86_400_000, remaining));
    };
    schedule();
    document.addEventListener("visibilitychange", prune);
    return () => {
      window.clearTimeout(timeout);
      document.removeEventListener("visibilitychange", prune);
    };
  }, [chats, dispatch, messages]);
}

export function useVisibleMessages<T extends { expiresAt?: string }>(messages: T[]) {
  const [now, setNow] = useState(Date.now);
  const visible = messages.filter(({ expiresAt }) => !expiresAt || Date.parse(expiresAt) > now);
  useEffect(() => {
    const next = messages.reduce((earliest, { expiresAt }) => {
      const time = expiresAt ? Date.parse(expiresAt) : NaN;
      return time > now ? Math.min(earliest, time) : earliest;
    }, Infinity);
    if (!Number.isFinite(next)) return;
    const update = () => setNow(Date.now());
    const timer = window.setTimeout(update, Math.min(86_400_000, Math.max(0, next - Date.now())));
    document.addEventListener("visibilitychange", update);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", update);
    };
  }, [messages, now]);
  return visible;
}
