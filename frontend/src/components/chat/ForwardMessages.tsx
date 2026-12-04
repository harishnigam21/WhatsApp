"use client";

import { Forward, Search, X } from "lucide-react";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import toast from "react-hot-toast";
import useApi from "@/hooks/useApi";
import { store, useAppDispatch, useAppSelector } from "@/redux/Store";
import { requestChatSync } from "@/redux/slices/ChatSlice";
import type { ActiveContact, Contact, MessageType } from "@/redux/slices/ChatSlice";
import { playMessageSound } from "@/services/MessageAudio";

const maxMessages = 20;
const maxRecipients = 20;

type Recipient = Pick<Contact, "_id" | "name" | "fullPhone">;
type ForwardResult =
  | { recipientId: string; success: true; messageData: MessageType[] }
  | { recipientId: string; success: false; error: string };

export default function ForwardMessages({ messageIds, onClose, onForwarded }: {
  messageIds: string[];
  onClose: () => void;
  onForwarded?: () => void;
}) {
  const titleId = useId();
  const descriptionId = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const searchInput = useRef<HTMLInputElement>(null);
  const requestId = useRef<string | null>(null);
  const pending = useRef(false);
  const active = useRef(false);
  const dispatch = useAppDispatch();
  const contacts = useAppSelector((state) => state.chat.Contacts);
  const chats = useAppSelector((state) => state.chat.activeContacts);
  const preferences = useAppSelector((state) => state.chat.preferences);
  const owner = useAppSelector((state) => state.user.userInfo);
  const { sendRequest: loadContacts } = useApi<Contact[]>();
  const { sendRequest: loadChats } = useApi<ActiveContact[]>();
  const { sendRequest: forward } = useApi<{ results: ForwardResult[] }>();
  const [fetched, setFetched] = useState<Recipient[]>([]);
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [sent, setSent] = useState<Set<string>>(new Set());
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [sending, setSending] = useState(false);
  const [feedback, setFeedback] = useState("");
  const [recipientStatus, setRecipientStatus] = useState<"loading" | "ready" | "error">("loading");
  const [attempt, setAttempt] = useState(0);
  const sourceIds = [...new Set(messageIds)];
  const validSource = sourceIds.length > 0 && sourceIds.length <= maxMessages;

  useEffect(() => {
    const element = dialog.current;
    if (!element) return;
    active.current = true;
    const trigger = document.activeElement;
    element.showModal();
    searchInput.current?.focus();
    return () => {
      active.current = false;
      element.close();
      if (trigger instanceof HTMLElement && trigger.isConnected) trigger.focus();
    };
  }, []);

  useEffect(() => {
    let current = true;
    void Promise.all([loadContacts("api/users/contacts"), loadChats("api/users/active-contacts")]).then(([saved, recent]) => {
      if (!current) return;
      const savedContacts = Array.isArray(saved.data) && saved.success ? saved.data.filter(({ member }) => member) : [];
      const recentChats = Array.isArray(recent.data) && recent.success ? recent.data : [];
      if (saved.success || recent.success) {
        setFetched((previous) => [...new Map([...previous, ...recentChats, ...savedContacts].map((item) => [item._id, item])).values()]);
      }
      setRecipientStatus(saved.success && recent.success ? "ready" : "error");
    });
    return () => { current = false; };
  }, [attempt, loadChats, loadContacts]);

  const recipients = useMemo(() => {
    const self = owner ? [{ _id: owner._id, name: "You", fullPhone: "" }] : [];
    const byId = new Map([...fetched, ...chats, ...contacts.filter(({ member }) => member), ...self].map((item) => [item._id, item]));
    return [...byId.values()].filter(({ _id }) => !preferences?.[_id]?.blocked);
  }, [chats, contacts, fetched, owner, preferences]);
  const available = new Set(recipients.map(({ _id }) => _id));
  const selectedIds = [...selected].filter((id) => available.has(id) && !sent.has(id));
  const search = query.trim().toLocaleLowerCase();
  const visibleRecipients = recipients.filter(({ name, fullPhone }) =>
    name.toLocaleLowerCase().includes(search) || fullPhone.toLocaleLowerCase().includes(search));

  const close = () => {
    if (!pending.current) onClose();
  };

  const toggle = (id: string) => {
    setFeedback("");
    setSelected((current) => {
      const next = new Set(current);
      if (next.delete(id)) return next;
      if (selectedIds.length < maxRecipients) next.add(id);
      return next;
    });
  };

  const submit = async () => {
    if (pending.current || !validSource || selectedIds.length === 0) return;
    requestId.current ??= crypto.randomUUID();
    pending.current = true;
    setSending(true);
    setFeedback("");
    try {
      const response = await forward("api/message/forward", "POST", {
        requestId: requestId.current,
        messageIds: sourceIds,
        recipientIds: selectedIds,
      });
      if (!active.current) return;
      if (!response.success || !Array.isArray(response.data?.results)) {
        setFeedback(response.error || "Couldn't forward the messages. Try again.");
        return;
      }
      const resultById = new Map(response.data.results.map((result) => [result.recipientId, result]));
      const successes = selectedIds.filter((id) => resultById.get(id)?.success);
      const failures = selectedIds.filter((id) => !successes.includes(id));
      const totalSent = sent.size + successes.length;
      if (successes.length) {
        playMessageSound("sent");
        if (!store.getState().socket.isConnected) dispatch(requestChatSync(undefined));
      }
      if (!failures.length) {
        toast.success(`Forwarded to ${totalSent} ${totalSent === 1 ? "chat" : "chats"}`);
        onForwarded?.();
        onClose();
        return;
      }
      setSent((current) => new Set([...current, ...successes]));
      setSelected(new Set(failures));
      setErrors((current) => ({
        ...current,
        ...Object.fromEntries(failures.map((id) => {
          const result = resultById.get(id);
          return [id, result?.success === false ? result.error : "Couldn't verify delivery. Try again."];
        })),
      }));
      setFeedback(totalSent
        ? `Forwarded to ${totalSent} ${totalSent === 1 ? "chat" : "chats"}. Try again for the remaining chats.`
        : "Couldn't forward to the selected chats.");
    } finally {
      pending.current = false;
      if (active.current) setSending(false);
    }
  };

  return (
    <dialog
      ref={dialog}
      aria-labelledby={titleId}
      aria-describedby={descriptionId}
      onCancel={(event) => { event.preventDefault(); close(); }}
      className="m-auto max-h-[min(42rem,calc(100dvh-2rem))] w-[calc(100%-2rem)] max-w-md overflow-hidden rounded-3xl border border-borderhl/50 bg-bgtri text-txpri shadow-2xl backdrop:bg-black/60"
    >
      <div className="flex max-h-[inherit] flex-col">
        <header className="flex shrink-0 items-center justify-between gap-4 border-b border-borderhl/35 px-5 py-4">
          <div>
            <h2 id={titleId} className="text-lg font-semibold">Forward to</h2>
            <p id={descriptionId} className="mt-0.5 text-sm text-txsec">{sourceIds.length} {sourceIds.length === 1 ? "message" : "messages"}</p>
          </div>
          <button type="button" aria-label="Close forwarding dialog" onClick={close} disabled={sending} className="rounded-full p-2 text-txsec enabled:hover:bg-bgsec disabled:opacity-50">
            <X size={20} aria-hidden />
          </button>
        </header>
        <div className="shrink-0 px-4 py-3">
          <label className="flex items-center gap-2 rounded-xl bg-bgsec px-3 py-2 text-txsec focus-within:outline-2 focus-within:outline-pri">
            <Search size={17} aria-hidden />
            <input ref={searchInput} type="search" aria-label="Search recipients" placeholder="Search by name or phone" value={query} onChange={(event) => setQuery(event.target.value)} className="w-full bg-transparent text-sm text-txpri outline-none" />
          </label>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-3">
          {recipientStatus === "loading" && <p role="status" className="py-2 text-center text-sm text-txsec">Loading chats…</p>}
          {recipientStatus === "error" && (
            <div className="flex items-center justify-between gap-2 py-2 text-sm text-txsec">
              <p role="status">Some contacts couldn't load.</p>
              <button type="button" className="font-medium text-pri" onClick={() => { setRecipientStatus("loading"); setAttempt((value) => value + 1); }}>Retry</button>
            </div>
          )}
          {recipientStatus === "ready" && visibleRecipients.length === 0 && <p className="py-5 text-center text-sm text-txsec">{search ? "No matching contacts" : "No contacts to forward to"}</p>}
          <ul className="space-y-1">
            {visibleRecipients.map(({ _id, name, fullPhone }) => {
              const alreadySent = sent.has(_id);
              const checked = selected.has(_id) || alreadySent;
              return (
                <li key={_id}>
                  <label className="flex min-h-12 items-center gap-3 rounded-xl px-3 py-2 hover:bg-bgsec">
                    <input type="checkbox" className="size-4 shrink-0 accent-pri" checked={checked} disabled={sending || alreadySent || (!checked && selectedIds.length >= maxRecipients)} onChange={() => toggle(_id)} />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-medium">{name}</span>
                      {fullPhone && name !== fullPhone && <span className="block truncate text-xs text-txsec">{fullPhone}</span>}
                      {!alreadySent && errors[_id] && <span className="block text-xs text-danger">{errors[_id]}</span>}
                    </span>
                    {alreadySent && <span className="text-xs font-medium text-pri">Sent</span>}
                  </label>
                </li>
              );
            })}
          </ul>
        </div>
        <footer className="shrink-0 space-y-2 border-t border-borderhl/35 px-5 py-4">
          {!validSource && <p role="alert" className="text-sm text-danger">{sourceIds.length ? `Select up to ${maxMessages} messages to forward.` : "Select a message to forward."}</p>}
          {feedback && <p role="status" className="text-sm text-txsec">{feedback}</p>}
          <div className="flex items-center justify-between gap-3">
            <span className="text-sm text-txsec">{selectedIds.length} of {maxRecipients} chats selected</span>
            <button type="button" disabled={sending || !validSource || selectedIds.length === 0} onClick={() => void submit()} className="inline-flex items-center gap-2 rounded-xl bg-pri px-4 py-2 text-sm font-semibold text-on-pri disabled:opacity-50">
              <Forward size={17} aria-hidden />
              {sending ? "Forwarding…" : feedback ? "Try again" : "Forward"}
            </button>
          </div>
        </footer>
      </div>
    </dialog>
  );
}
