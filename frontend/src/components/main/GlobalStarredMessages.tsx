"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { ArrowLeft, ChevronRight, Paperclip, Star } from "lucide-react";
import useApi from "@/hooks/useApi";
import { useVisibleMessages } from "@/hooks/useMessageExpiry";

type StarredMessage = {
  _id: string;
  contactId: string;
  chatName: string;
  fromYou: boolean;
  createdAt: string;
  expiresAt?: string;
  content?: string;
  attachmentNames: string[];
};

type StarredPage = { messages: StarredMessage[]; next: string | null };

export default function GlobalStarredMessages({ onBack }: { onBack: () => void }) {
  const { sendRequest } = useApi<StarredPage>();
  const [messages, setMessages] = useState<StarredMessage[]>([]);
  const visible = useVisibleMessages(messages);
  const [cursor, setCursor] = useState<string | null>(null);
  const [next, setNext] = useState<string | null>(null);
  const [status, setStatus] = useState<"loading" | "loaded" | "error">("loading");
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let active = true;
    const query = cursor ? `?cursor=${encodeURIComponent(cursor)}` : "";
    void sendRequest(`api/chat/starred-messages${query}`).then(({ success, data }) => {
      if (!active) return;
      if (!success || !data || !Array.isArray(data.messages)) {
        setStatus("error");
        return;
      }
      setMessages((previous) => cursor
        ? [...new Map([...previous, ...data.messages].map((item) => [item._id, item])).values()]
        : data.messages);
      setNext(data.next);
      setStatus("loaded");
    });
    return () => { active = false; };
  }, [attempt, cursor, sendRequest]);

  return (
    <section className="flex h-full min-h-0 flex-col bg-chat-list" aria-label="Starred messages">
      <header className="flex shrink-0 items-center gap-3 border-b border-borderhl/35 px-3 py-3.5">
        <button type="button" aria-label="Back to chats" onClick={onBack} className="rounded-full p-2.5 text-txsec hover:bg-bgsec focus-visible:outline-2 focus-visible:outline-pri">
          <ArrowLeft size={20} aria-hidden />
        </button>
        <h2 className="text-lg font-semibold">Starred messages</h2>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto p-3 scrollbar-thin" aria-busy={status === "loading"}>
        <ul className="space-y-2">
          {visible.map((message) => (
            <li key={message._id}>
              <Link href={`/c=${message.contactId}`} onClick={onBack} className="group flex items-start gap-3 rounded-2xl border border-borderhl/35 bg-bgsec/60 p-3 transition-colors hover:border-pri/45 focus-visible:outline-2 focus-visible:outline-pri">
                <span className="grid size-8 shrink-0 place-items-center rounded-full bg-pri/12 text-pri"><Star size={16} aria-hidden /></span>
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex flex-wrap items-center justify-between gap-x-2">
                    <p className="min-w-0 truncate text-sm font-semibold">{message.chatName}</p>
                    <time dateTime={message.createdAt} className="text-xs text-txsec">{new Date(message.createdAt).toLocaleDateString()}</time>
                  </div>
                  {message.content && <p className="line-clamp-3 whitespace-pre-line break-words text-sm">{message.fromYou && <span className="text-txsec">You: </span>}{message.content}</p>}
                  {!!message.attachmentNames?.length && (
                    <p className="flex min-w-0 items-center gap-1.5 text-xs text-txsec">
                      <Paperclip size={14} className="shrink-0" aria-hidden />
                      <span className="truncate">{message.attachmentNames.join(", ")}</span>
                    </p>
                  )}
                </div>
                <ChevronRight size={16} className="mt-1 shrink-0 text-txsec group-hover:text-pri" aria-hidden />
              </Link>
            </li>
          ))}
        </ul>
        {status === "loaded" && !visible.length && (
          <div className="grid justify-items-center gap-3 px-3 py-10 text-center text-sm text-txsec">
            <Star size={24} aria-hidden />
            <p>No starred messages yet.</p>
          </div>
        )}
        {status === "loading" && <p role="status" className="px-2 py-3 text-sm text-txsec">Loading starred messages…</p>}
        {status === "error" && (
          <div role="alert" className="flex items-center justify-between gap-2 px-2 py-3 text-sm">
            <span>Couldn’t load starred messages.</span>
            <button type="button" className="font-medium text-pri" onClick={() => {
              setStatus("loading");
              setAttempt((value) => value + 1);
            }}>Retry</button>
          </div>
        )}
        {status === "loaded" && next && (
          <button type="button" onClick={() => {
            setStatus("loading");
            setCursor(next);
          }} className="mt-3 rounded-xl px-3 py-2 text-sm font-medium text-pri hover:bg-pri/10">Load older messages</button>
        )}
      </div>
    </section>
  );
}
