import { useEffect, useState } from "react";
import useApi from "@/hooks/useApi";
import type { MessageType } from "@/redux/slices/ChatSlice";
import { useVisibleMessages } from "@/hooks/useMessageExpiry";

export type LibraryView = "media" | "links" | "docs" | "starred" | "pinned" | "search";
type MessagePage = { messages: MessageType[]; next: string | null };

const labels: Record<LibraryView, string> = {
  media: "Media", links: "Links", docs: "Docs", starred: "Starred messages", pinned: "Pinned messages", search: "Search messages",
};

function webUrl(value: string) {
  try {
    const url = new URL(value);
    return ["http:", "https:"].includes(url.protocol) ? url.href : undefined;
  } catch {
    return undefined;
  }
}

function AttachmentLinks({ message, view }: { message: MessageType; view: LibraryView }) {
  return message.attachments?.filter((attachment) => {
    const media = ["image", "video"].includes(attachment.resource_type);
    return view === "media" ? media : view === "docs" ? !media : true;
  }).map((attachment) => {
    const href = webUrl(attachment.url);
    if (!href) return null;
    const image = attachment.resource_type === "image" && webUrl(attachment.thumbnail ?? attachment.url);
    return (
      <a key={attachment._id || attachment.url} href={href} target="_blank" rel="noreferrer" className="block break-all text-sm text-pri underline">
        {view === "media" && image && <img src={image} loading="lazy" alt="" className="mb-1 aspect-square w-28 rounded-md object-cover" />}
        {attachment.name || "Open attachment"}
      </a>
    );
  });
}

function MessageResults({ contactId, view, query }: { contactId: string; view: LibraryView; query: string }) {
  const { sendRequest, loading } = useApi<MessagePage>();
  const [messages, setMessages] = useState<MessageType[]>([]);
  const visible = useVisibleMessages(messages);
  const [next, setNext] = useState<string | null>(null);
  const [cursor, setCursor] = useState<string | null>(null);
  const [retry, setRetry] = useState(0);
  const [error, setError] = useState(false);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    let active = true;
    const params = new URLSearchParams({ view });
    if (query) params.set("q", query);
    if (cursor) params.set("cursor", cursor);
    setError(false);
    void sendRequest(`api/chat/${contactId}?${params}`).then(({ success, data }) => {
      if (!active) return;
      if (!success || !data || !Array.isArray(data.messages)) return setError(true);
      setMessages((previous) => cursor ? [...previous, ...[...data.messages].reverse()] : [...data.messages].reverse());
      setNext(data.next);
      setLoaded(true);
    });
    return () => { active = false; };
  }, [contactId, cursor, query, retry, sendRequest, view]);

  return (
    <div className="space-y-2" aria-busy={loading}>
      {visible.map((message) => (
        <article key={message._id} className="space-y-2 rounded-2xl border border-borderhl/40 bg-bgsec p-3">
          <time className="text-xs text-txsec">{new Date(message.createdAt).toLocaleString()}</time>
          {view === "links" ? [...new Set(message.content?.match(/https?:\/\/[^\s<>]+/gi) ?? [])].map((link) => {
            const href = webUrl(link);
            return href && <a key={link} href={href} target="_blank" rel="noreferrer" className="block break-all text-sm text-pri underline">{link}</a>;
          }) : (
            <>
              {(view === "search" || view === "starred" || view === "pinned") && <p className="whitespace-pre-wrap break-words text-sm">{message.content}</p>}
              <AttachmentLinks message={message} view={view} />
            </>
          )}
        </article>
      ))}
      {loaded && visible.length === 0 && <p className="p-3 text-sm text-txpri/70">No matching messages.</p>}
      {loading && <p role="status" className="text-sm">Loading messages…</p>}
      {error && <button type="button" onClick={() => setRetry((value) => value + 1)} className="text-sm text-pri">Couldn’t load messages. Retry</button>}
      {!loading && !error && next && <button type="button" onClick={() => setCursor(next)} className="text-sm text-pri">Load older results</button>}
    </div>
  );
}

export default function ContactMessageLibrary({ contactId, view, setView }: {
  contactId: string;
  view: LibraryView;
  setView: (view: LibraryView) => void;
}) {
  const [input, setInput] = useState("");
  const [query, setQuery] = useState("");

  return (
    <div className="space-y-4 p-4">
      {(["media", "links", "docs"] as LibraryView[]).includes(view) && (
        <div className="flex gap-2" aria-label="Shared content">
          {(["media", "links", "docs"] as const).map((tab) => (
            <button key={tab} type="button" aria-pressed={tab === view} onClick={() => setView(tab)} className="rounded-full border border-borderhl/50 px-4 py-2 text-sm text-txsec transition-colors hover:bg-borderhl/20 aria-pressed:border-pri/40 aria-pressed:bg-pri/15 aria-pressed:text-txpri">{labels[tab]}</button>
          ))}
        </div>
      )}
      {view === "search" && (
        <form className="flex gap-2" onSubmit={(event) => { event.preventDefault(); setQuery(input.trim()); }}>
          <input type="search" aria-label="Find text in this chat" maxLength={100} placeholder="Search messages" value={input} onChange={(event) => setInput(event.target.value)} className="min-w-0 flex-1 rounded-xl border border-borderhl/50 bg-bgsec px-3 py-2.5 outline-none focus:border-pri/70" />
          <button type="submit" className="rounded-xl bg-pri px-4 text-sm font-semibold text-on-pri hover:bg-pri/85">Search</button>
        </form>
      )}
      {(view !== "search" || query) && <MessageResults key={`${contactId}:${view}:${query}`} contactId={contactId} view={view} query={query} />}
    </div>
  );
}
