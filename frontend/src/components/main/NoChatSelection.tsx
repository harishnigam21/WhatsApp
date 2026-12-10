"use client";

import { ArrowRight, FileText, Phone, Search, UserPlus, X } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useContext, useEffect, useId, useMemo, useRef, useState } from "react";
import { FullLoading } from "@/app/(main)/[cid]/loading";
import useApi from "@/hooks/useApi";
import { useActiveContactsRequest } from "@/hooks/useActiveContactsRequest";
import { useAppDispatch, useAppSelector } from "@/redux/Store";
import { initiateAudioCall, isActiveCall } from "@/redux/callActions";
import { setContact, setSelectedContactLoading, type Contact } from "@/redux/slices/ChatSlice";
import { formatBytes } from "@/utils/formatBytes";
import { DocumentDraftContext, documentPickerAccept } from "./DocumentDraft";

type Shortcut = "document" | "call";
type Recipient = Pick<Contact, "_id" | "name" | "fullPhone">;

function RecipientPicker({ mode, onClose }: { mode: Shortcut; onClose: () => void }) {
  const titleId = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const searchInput = useRef<HTMLInputElement>(null);
  const [search, setSearch] = useState("");
  const [recipientId, setRecipientId] = useState<string>();
  const [fetched, setFetched] = useState<Recipient[]>([]);
  const [status, setStatus] = useState<"loading" | "ready" | "error">("loading");
  const [attempt, setAttempt] = useState(0);
  const [error, setError] = useState("");
  const { sendRequest } = useApi<Contact[]>();
  const loadChats = useActiveContactsRequest();
  const { Contacts, activeContacts, preferences } = useAppSelector((state) => state.chat);
  const owner = useAppSelector((state) => state.user.userInfo?._id);
  const canCall = useAppSelector(({ call, socket }) =>
    socket.isConnected && !call.isRequestingMedia && !isActiveCall(call.status));
  const dispatch = useAppDispatch();
  const router = useRouter();
  const draft = useContext(DocumentDraftContext);

  useEffect(() => {
    const element = dialog.current;
    if (!element) return;
    const trigger = document.activeElement;
    element.showModal();
    searchInput.current?.focus();
    return () => {
      element.close();
      if (trigger instanceof HTMLElement && trigger.isConnected) trigger.focus();
    };
  }, []);

  useEffect(() => {
    let active = true;
    void Promise.all([sendRequest("api/users/contacts"), loadChats()]).then(([saved, recent]) => {
      if (!active) return;
      const contacts = Array.isArray(saved.data) && saved.success ? saved.data : [];
      const chats = Array.isArray(recent.data) && recent.success ? recent.data : [];
      if (Array.isArray(saved.data) && saved.success) dispatch(setContact(contacts));
      setFetched([...chats, ...contacts.filter(({ member }) => member)]);
      setStatus(saved.success && recent.success ? "ready" : "error");
    });
    return () => { active = false; };
  }, [attempt, dispatch, loadChats, sendRequest]);

  const recipients = useMemo(() => {
    const source: Recipient[] = [...fetched, ...activeContacts, ...Contacts.filter(({ member }) => member)];
    if (mode === "document" && owner) source.push({ _id: owner, name: "You", fullPhone: "" });
    return [...new Map(source.map((item) => [item._id, item])).values()]
      .filter(({ _id }) => !preferences?.[_id]?.blocked && (mode === "document" || _id !== owner))
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [Contacts, activeContacts, fetched, mode, owner, preferences]);
  const target = recipients.find(({ _id }) => _id === recipientId);
  const query = search.trim().toLocaleLowerCase();
  const visible = recipients.filter(({ name, fullPhone }) =>
    name.toLocaleLowerCase().includes(query) || fullPhone.toLocaleLowerCase().includes(query));

  const pickRecipient = (id: string) => {
    if (mode === "call") {
      if (!canCall) return;
      dispatch(initiateAudioCall(id));
      onClose();
      return;
    }
    setRecipientId(id);
    setError("");
  };

  const openDraft = (files: File[]) => {
    if (!files.length || !draft || !target || !owner) return;
    const limit = Number(process.env.NEXT_PUBLIC_ATTACHMENT_SIZE) || 10_485_760;
    if (files.some((file) => file.size > limit)) {
      setError(`Choose files up to ${formatBytes(limit)} each.`);
      return;
    }
    draft.current = { owner, recipient: target._id, files };
    dispatch(setSelectedContactLoading(true));
    router.push(`/c=${target._id}`);
    onClose();
  };

  return (
    <dialog
      ref={dialog}
      aria-labelledby={titleId}
      onCancel={(event) => { event.preventDefault(); onClose(); }}
      className="m-auto w-[calc(100%-2rem)] max-w-md overflow-hidden rounded-3xl border border-borderhl/50 bg-bgtri text-txpri shadow-2xl backdrop:bg-black/60"
    >
      <div className="flex max-h-[min(36rem,calc(100dvh-2rem))] flex-col">
        <header className="flex items-center justify-between gap-3 border-b border-borderhl/40 px-4 py-3">
          <h2 id={titleId} className="text-lg font-semibold">{mode === "call" ? "Start an audio call" : "Send documents"}</h2>
          <button type="button" onClick={onClose} aria-label="Close contact picker" className="rounded-full p-2 text-txsec hover:bg-bgsec"><X size={19} aria-hidden /></button>
        </header>
        <label className="m-4 flex shrink-0 items-center gap-2 rounded-xl bg-bgsec px-3 py-2 text-txsec focus-within:outline-2 focus-within:outline-pri">
          <Search size={17} aria-hidden />
          <input ref={searchInput} type="search" aria-label="Search contacts" placeholder="Search contacts" className="min-w-0 flex-1 text-sm text-txpri outline-none" value={search} onChange={(event) => setSearch(event.target.value)} />
        </label>
        <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-4">
          {mode === "call" && !canCall && <p role="status" className="pb-2 text-sm text-txsec">Calling is currently unavailable.</p>}
          {status === "loading" && <p role="status" className="pb-2 text-sm text-txsec">Loading contacts…</p>}
          {status === "error" && (
            <div className="flex items-center justify-between gap-2 pb-2 text-sm text-txsec">
              <p role="status">Some contacts couldn’t load.</p>
              <button type="button" className="font-semibold text-pri" onClick={() => { setStatus("loading"); setAttempt((value) => value + 1); }}>Retry</button>
            </div>
          )}
          {status !== "loading" && !visible.length && <p className="py-4 text-center text-sm text-txsec">{query ? "No matching contacts." : "Add a contact to get started."}</p>}
          <ul className="space-y-1">
            {visible.map(({ _id, name, fullPhone }) => (
              <li key={_id}>
                <button
                  type="button"
                  disabled={mode === "call" && !canCall}
                  aria-pressed={mode === "document" ? recipientId === _id : undefined}
                  onClick={() => pickRecipient(_id)}
                  className="flex min-h-12 w-full items-center justify-between gap-2 rounded-xl px-3 py-2 text-left hover:bg-bgsec aria-pressed:bg-pri/15 disabled:opacity-50"
                >
                  <span className="min-w-0">
                    <span className="block truncate text-sm font-medium">{name}</span>
                    {fullPhone && name !== fullPhone && <span className="block truncate text-xs text-txsec">{fullPhone}</span>}
                  </span>
                  {mode === "call" && <Phone size={16} className="shrink-0 text-pri" aria-hidden />}
                </button>
              </li>
            ))}
          </ul>
          {!recipients.length && status !== "loading" && <Link href="/contact" onClick={onClose} className="block py-2 text-center text-sm font-semibold text-pri">Add contact</Link>}
        </div>
        {mode === "document" && (
          <footer className="shrink-0 space-y-2 border-t border-borderhl/40 px-4 py-3">
            {error && <p role="alert" className="text-sm text-danger">{error}</p>}
            <label className="block text-sm font-medium">
              {target ? `Choose files for ${target.name}` : "Select a recipient to choose files"}
              <input type="file" accept={documentPickerAccept} multiple disabled={!target || !draft} className="mt-2 block w-full text-xs file:mr-2 file:rounded-lg file:border-0 file:bg-pri file:px-3 file:py-2 file:font-semibold file:text-on-pri disabled:opacity-50"
                onChange={(event) => {
                  const files = Array.from(event.currentTarget.files ?? []);
                  event.currentTarget.value = "";
                  openDraft(files);
                }} />
            </label>
          </footer>
        )}
      </div>
    </dialog>
  );
}

function CallingIllustration() {
  const clipId = useId();
  const keyTimes = "0;0.30;0.43;0.48;0.61;0.72;0.85;0.87;1";

  return (
    <div className="mx-auto mb-4 h-35 w-50 max-w-full">
      <svg
        aria-hidden="true"
        xmlns="http://w3.org"
        viewBox="0 0 400 200"
        width="100%"
        height="100%"
      >
        <defs>
          <clipPath id={clipId}>
            <rect
              x="110"
              y="44"
              width="220"
              height="144"
              rx="14"
              ry="14"
            />
          </clipPath>
        </defs>

        <g
          stroke="#0E1E14"
          strokeWidth="3"
          strokeLinejoin="round"
          strokeLinecap="round"
        >
          <rect
            x="80"
            y="65"
            width="216"
            height="135"
            rx="14"
            ry="14"
            fill="#E3F9EC"
          />

          <path
            d="M 60,200 L 340,200 C 340,200 335,216 320,216 L 80,216 C 65,216 60,200 60,200 Z"
            fill="#E3F9EC"
          />

          <path
            d="M 158,200 L 242,200 L 234,208 L 166,208 Z"
            fill="#BCEAD0"
          />
        </g>

        <rect
          x="110"
          y="44"
          width="220"
          height="144"
          rx="14"
          ry="14"
          fill="#FDF7F2"
          stroke="#0E1E14"
          strokeWidth="3.5"
        />

        <g clipPath={`url(#${clipId})`}>
          <rect
            x="110"
            y="44"
            width="72"
            height="144"
            fill="#20D663"
            stroke="#0E1E14"
            strokeWidth="3.5"
          />
          <path
            d="M 122,56 L 130,64 M 130,56 L 122,64"
            stroke="#0E1E14"
            strokeWidth="3"
            strokeLinecap="round"
          />
          <line
            x1="126"
            y1="94"
            x2="168"
            y2="94"
            stroke="#0E1E14"
            strokeWidth="3.5"
            strokeLinecap="round"
          />
          <line
            x1="126"
            y1="112"
            x2="168"
            y2="112"
            stroke="#0E1E14"
            strokeWidth="3.5"
            strokeLinecap="round"
          />
          <line
            x1="126"
            y1="130"
            x2="168"
            y2="130"
            stroke="#0E1E14"
            strokeWidth="3.5"
            strokeLinecap="round"
          />
          <g transform="translate(258 112) scale(.5)">
            <g>
              <animateTransform attributeName="transform" type="scale" dur="4s" repeatCount="indefinite" keyTimes={keyTimes} values="1;1;0;0;0;0;0;0;1" />
              <path
                transform="translate(-251 -128)"
                d="M 207 75
         C 200 75 195 80 195 87
         C 195 111 211 135 229 153
         C 247 171 271 181 295 181
         C 302 181 307 176 307 169
         L 307 151
         C 307 144 303 140 296 140
         L 280 140
         C 275 140 271 143 268 148
         L 260 158
         C 244 151 230 137 222 121
         L 232 113
         C 237 110 240 106 240 101
         L 240 86
         C 240 79 236 75 229 75
         Z"
                fill="#20D663"
                stroke="#0E1E14"
                strokeWidth="3.5"
                strokeLinejoin="round"
                strokeLinecap="round"
              />
            </g>
          </g>
          <g
            transform="translate(258 112) scale(.7)"
            stroke="#0E1E14"
            strokeWidth="3.5"
            strokeLinejoin="round"
            strokeLinecap="round"
          >
            <g transform="scale(0)">
              <animateTransform attributeName="transform" type="scale" dur="4s" repeatCount="indefinite" keyTimes={keyTimes} values="0;0;0;0;1;1;0;0;0" />
              <g transform="translate(-225.5 -115)">
              {/* Camera body */}
              <rect
                x="183"
                y="91"
                width="58"
                height="48"
                rx="8"
                fill="#20D663"
              />

              {/* Camera lens / side */}
              <path
                d="M 241 104 L 263 91 Q 268 89 268 96 L 268 134 Q 268 141 263 138 L 241 126 Z"
                fill="#20D663"
              />
              </g>
            </g>
          </g>
        </g>
      </svg>
    </div>
  );
}

const shortcut = "flex min-h-20 min-w-0 flex-col items-center justify-center gap-2 rounded-2xl border border-borderhl/40 bg-bgtri/65 px-2 py-3 text-center text-sm font-medium hover:border-pri/45 hover:bg-bgtri focus-visible:outline-2 focus-visible:outline-pri";

export default function NoChatSelection() {
  const [mode, setMode] = useState<Shortcut | null>(null);
  const { selectedContact, selectedContactLoading } = useAppSelector((state) => state.chat);
  if (selectedContactLoading) return <FullLoading />;
  if (selectedContact) return null;

  return (
    <section className="grid min-h-0 min-w-0 flex-1 place-items-center overflow-y-auto bg-chat-canvas p-5 text-txpri" aria-label="Chat shortcuts">
      <div className="w-full max-w-sm space-y-5">
        <div className="rounded-3xl border border-borderhl/40 bg-bgtri/80 px-5 py-7 text-center">
          <CallingIllustration />
          <h1 className="text-xl font-semibold tracking-tight">Stay in touch</h1>
          <p className="mt-1.5 text-sm text-txsec">Start an audio call or pick up where you left off in your call history.</p>
          <Link href="/calls" className="mt-5 inline-flex items-center gap-2 rounded-xl bg-pri px-4 py-2.5 text-sm font-semibold text-on-pri focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-pri">
            Go to Calls <ArrowRight size={16} aria-hidden />
          </Link>
        </div>
        <div className="grid grid-cols-3 gap-2">
          <button type="button" className={shortcut} onClick={() => setMode("document")}><FileText size={20} aria-hidden /> Send document</button>
          <Link href="/contact" className={shortcut}><UserPlus size={20} aria-hidden /> Add contact</Link>
          <button type="button" className={shortcut} onClick={() => setMode("call")}><Phone size={20} aria-hidden /> New call</button>
        </div>
      </div>
      {mode && <RecipientPicker key={mode} mode={mode} onClose={() => setMode(null)} />}
    </section>
  );
}
