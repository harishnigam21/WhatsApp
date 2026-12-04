"use client";

import { ArrowDownLeft, ArrowLeft, ArrowUpRight, ChevronRight, Clock, Phone, PhoneMissed, Trash2, UserRound, Video } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useAppDispatch, useAppSelector } from "@/redux/Store";
import { historyAudioCallback } from "@/redux/callActions";
import {
  historyFilterChanged, historyViewClosed, loadCallDetails, loadCallHistory, removeCallHistory,
} from "@/redux/slices/CallHistorySlice";
import type { HistoryFilter, HistoryItem, HistoryStatus } from "@/services/calling/callHistoryApi";
import { observeHistoryPagination } from "@/services/calling/observeHistoryPagination";

const filters: { value: HistoryFilter; label: string }[] = [
  { value: "all", label: "All calls" },
  { value: "missed", label: "Missed" },
  { value: "incoming", label: "Incoming" },
  { value: "outgoing", label: "Outgoing" },
];
const statusText = {
  completed: "Completed", missed: "Missed", rejected: "Declined", cancelled: "Cancelled", failed: "Failed",
};
const failureText: Record<string, string> = {
  participant_disconnected: "A participant lost their connection.",
  media_failed: "The audio connection failed.",
  ice_recovery_exhausted: "The audio connection could not be restored.",
};
const focus = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-pri";
const iconButton = `grid size-10 shrink-0 place-items-center rounded-full transition-colors disabled:opacity-35 ${focus}`;
const textButton = `rounded-full px-4 py-2 text-sm font-medium transition-colors enabled:hover:bg-borderhl/30 disabled:opacity-50 ${focus}`;
const statusColor: Record<HistoryStatus, string> = {
  completed: "bg-pri/10 text-pri",
  missed: "bg-danger/10 text-danger",
  failed: "bg-danger/10 text-danger",
  rejected: "bg-borderhl/15 text-txsec",
  cancelled: "bg-borderhl/15 text-txsec",
};
const shortTime = new Intl.DateTimeFormat(undefined, { timeStyle: "short" });
const dayTitle = new Intl.DateTimeFormat(undefined, { weekday: "short", month: "short", day: "numeric", year: "numeric" });

function groupByDay(items: HistoryItem[]) {
  const today = new Date();
  const yesterday = new Date(today);
  yesterday.setDate(today.getDate() - 1);
  const groups = new Map<string, { title: string; items: HistoryItem[] }>();
  for (const item of items) {
    const date = new Date(item.initiatedAt);
    const key = date.toDateString();
    const existing = groups.get(key);
    if (existing) existing.items.push(item);
    else {
      const title = key === today.toDateString() ? "Today"
        : key === yesterday.toDateString() ? "Yesterday" : dayTitle.format(date);
      groups.set(key, { title, items: [item] });
    }
  }
  return [...groups.entries()];
}

const dateTime = (value: string | null) => value ? new Date(value).toLocaleString(undefined, {
  dateStyle: "medium", timeStyle: "short",
}) : "—";

function duration(seconds: number) {
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor(seconds / 60) % 60;
  const remainder = Math.floor(seconds) % 60;
  return hours ? `${hours}h ${minutes}m ${remainder}s`
    : minutes ? `${minutes}m ${remainder}s` : `${remainder}s`;
}

function Avatar({ item, large = false }: { item: HistoryItem; large?: boolean }) {
  const [failed, setFailed] = useState(false);
  const pic = item.otherParticipant.pic;
  const size = large ? "size-16" : "size-11";
  if (!pic || failed) {
    return <span className={`grid shrink-0 place-items-center rounded-full bg-pri/12 text-pri ${size}`}><UserRound size={large ? 28 : 21} aria-hidden /></span>;
  }
  return (
    // Profile photos use the same remote URLs as chat avatars.
    // eslint-disable-next-line @next/next/no-img-element
    <img src={pic} alt="" className={`shrink-0 rounded-full bg-bgsec object-cover ${size}`} onError={() => setFailed(true)} />
  );
}

function CallDetails({ item, onBack }: { item: HistoryItem; onBack: () => void }) {
  const dispatch = useAppDispatch();
  const [detail, setDetail] = useState<HistoryItem>();
  const [error, setError] = useState("");
  const [attempt, retry] = useState(0);
  const callId = item.callId;
  useEffect(() => {
    let active = true;
    const request = dispatch(loadCallDetails(callId));
    void request.unwrap().then(
      (result) => { if (active) setDetail(result); },
      (reason: unknown) => { if (active) setError(typeof reason === "string" ? reason : "Could not load call details."); },
    );
    return () => { active = false; request.abort(); };
  }, [attempt, callId, dispatch]);
  const call = detail ?? item;
  const fields = [
    ["Direction", call.direction === "incoming" ? "Incoming" : "Outgoing"],
    ["Type", call.type === "audio" ? "Audio" : "Video"],
    ["Initiated", dateTime(call.initiatedAt)],
    ["Answered", dateTime(call.answeredAt)],
    ["Connected", dateTime(call.connectedAt)],
    ["Ended", dateTime(call.endedAt)],
    ["Duration", call.connectedAt ? duration(call.durationSeconds) : "—"],
  ];
  return (
    <article className="space-y-5 py-5">
      <button className={`${textButton} inline-flex items-center gap-2 text-txsec`} type="button" onClick={onBack}>
        <ArrowLeft size={17} aria-hidden /> Back to calls
      </button>
      <div className="flex items-center gap-4 rounded-3xl border border-borderhl/40 bg-linear-to-br from-bgsec to-bgtri p-5 sm:p-6">
        <Avatar key={call.otherParticipant.pic} item={call} large />
        <div className="min-w-0 space-y-2">
          <h2 className="wrap-break-word text-xl font-semibold tracking-tight">{call.otherParticipant.name ?? "Unknown contact"}</h2>
          <span className={`inline-flex rounded-full px-2.5 py-1 text-xs font-semibold ${statusColor[call.status]}`}>{statusText[call.status]}</span>
        </div>
      </div>
      {error ? (
        <div className="flex items-center gap-2 text-sm text-txsec" role="alert">
          <span>{error}</span>
          <button className={textButton} type="button" onClick={() => { setError(""); retry(attempt + 1); }}>Retry</button>
        </div>
      ) : !detail && <p className="text-sm text-txsec" role="status">Checking call details…</p>}
      <dl className="divide-y divide-borderhl/30 overflow-hidden rounded-2xl border border-borderhl/40 bg-bgsec/45">
        {fields.map(([label, value]) => (
          <div key={label} className="flex flex-wrap justify-between gap-2 px-4 py-3 text-sm">
            <dt className="text-txsec">{label}</dt><dd className="font-medium tabular-nums">{value}</dd>
          </div>
        ))}
      </dl>
      {call.status === "failed" && <p className="text-sm text-txsec">{failureText[call.endReason ?? ""] ?? "The call could not continue."}</p>}
    </article>
  );
}

type Abortable = { abort(): void };

export default function CallHistoryPanel() {
  const ownerId = useAppSelector((state) => state.callHistory.ownerId);
  return <HistoryView key={ownerId ?? "signed-out"} />;
}

function HistoryView() {
  const dispatch = useAppDispatch();
  const router = useRouter();
  const history = useAppSelector((state) => state.callHistory);
  const loginStatus = useAppSelector((state) => state.user.loginStatus);
  const socketConnected = useAppSelector((state) => state.socket.isConnected);
  const callUnavailable = useAppSelector((state) =>
    state.call.isRequestingMedia || ["initiating", "ringing", "connecting", "connected"].includes(state.call.status));
  const [detailsId, setDetailsId] = useState<string | null>(null);
  const [confirmId, setConfirmId] = useState<string | null>(null);
  const pageRequest = useRef<Abortable | null>(null);
  const deletionRequests = useRef(new Set<Abortable>());
  const scrollPane = useRef<HTMLElement>(null);
  const listScrollTop = useRef(0);
  const moreTarget = useRef<HTMLDivElement>(null);
  const paginationProgress = useRef({ scrollTop: 0, underfillUsed: false });
  const { ownerId, filter, reconnectVersion, nextCursor, pending, error } = history;
  const load = useCallback((cursor: string | null) => {
    if (pageRequest.current) return;
    const request = dispatch(loadCallHistory({ cursor }));
    pageRequest.current = request;
    void request.then(() => {
      if (pageRequest.current === request) pageRequest.current = null;
    });
  }, [dispatch]);

  useEffect(() => {
    if (loginStatus === "unauthenticated") router.replace("/login");
  }, [loginStatus, router]);
  useEffect(() => {
    if (scrollPane.current) scrollPane.current.scrollTop = 0;
    paginationProgress.current = { scrollTop: 0, underfillUsed: false };
  }, [filter, ownerId]);
  useEffect(() => {
    if (!ownerId) return;
    load(null);
    return () => {
      pageRequest.current?.abort();
      pageRequest.current = null;
      dispatch(historyViewClosed());
    };
  }, [dispatch, filter, load, ownerId, reconnectVersion]);
  useEffect(() => {
    const requests = deletionRequests.current;
    return () => {
      requests.forEach((request) => request.abort());
      requests.clear();
    };
  }, [ownerId]);

  const selected = history.items.find((item) => item.callId === detailsId);
  const showingDetails = Boolean(selected);
  const confirming = history.items.find((item) => item.callId === confirmId);
  useLayoutEffect(() => {
    if (scrollPane.current) scrollPane.current.scrollTop = showingDetails ? 0 : listScrollTop.current;
  }, [showingDetails]);
  useEffect(() => {
    const root = scrollPane.current;
    const target = moreTarget.current;
    if (!root || !target || !nextCursor || pending || error || selected || typeof IntersectionObserver === "undefined") return;
    return observeHistoryPagination(root, target, paginationProgress.current, () => load(nextCursor));
  }, [error, load, nextCursor, pending, selected]);
  const remove = (id: string) => {
    const request = dispatch(removeCallHistory(id));
    deletionRequests.current.add(request);
    void request.then(() => deletionRequests.current.delete(request));
    setConfirmId(null);
  };

  return (
    <section ref={scrollPane} className="min-h-0 min-w-0 flex-1 overflow-y-auto overscroll-y-contain bg-bgtri text-txpri [scrollbar-color:var(--color-borderhl)_transparent] scrollbar-gutter-stable scrollbar-thin" aria-label="Call history">
      <div className="mx-auto w-full max-w-4xl px-3 pb-8 sm:px-7 lg:px-10">
        <header className="sticky top-0 z-10 border-b border-borderhl/30 bg-bgtri/95 backdrop-blur">
          <div className="flex items-center justify-between gap-3 py-4 sm:py-6">
            <div className="flex items-center gap-3">
              <span className="grid size-10 place-items-center rounded-2xl bg-pri/12 text-pri"><Phone size={19} aria-hidden /></span>
              <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">Calls</h1>
            </div>
            <Link href="/" className={`${textButton} text-txsec min-[768px]:hidden`}>Back to chats</Link>
          </div>
          {!selected && (
            <div className="flex flex-wrap gap-1.5 pb-4" role="group" aria-label="Filter calls">
              {filters.map(({ value, label }) => (
                <button key={value} type="button" aria-pressed={filter === value}
                  className={`rounded-full border px-2.5 py-2 text-xs font-semibold transition-colors sm:px-4 sm:text-sm ${focus} ${filter === value ? "border-pri/35 bg-pri/15 text-pri" : "border-borderhl/40 text-txsec hover:bg-borderhl/20 hover:text-txpri"}`}
                  onClick={() => { setConfirmId(null); dispatch(historyFilterChanged(value)); }}>
                  {label}
                </button>
              ))}
            </div>
          )}
        </header>
        {selected ? (
          <CallDetails key={`${ownerId}:${selected.callId}`} item={selected} onBack={() => setDetailsId(null)} />
        ) : (
          <div className="space-y-5 pt-5">
            {history.error && (
              <div className="flex items-center justify-between gap-2 rounded-xl bg-bgsec px-4 py-2 text-sm" role="alert">
                <span>{history.error}</span>
                <button type="button" className={textButton} onClick={() => load(history.errorCursor)}>Retry</button>
              </div>
            )}
            {history.deletionError && <p className="py-2 text-sm text-txsec" role="alert">{history.deletionError}</p>}
            {!history.loaded && !history.error && (
              <div aria-label="Loading calls" role="status" className="space-y-2">
                {[1, 2, 3].map((id) => <div key={id} className="h-18 rounded-2xl bg-bgsec motion-safe:animate-pulse" />)}
              </div>
            )}
            {history.loaded && history.items.length === 0 && !history.error &&
              <div className="grid justify-items-center gap-3 rounded-3xl border border-dashed border-borderhl/50 px-4 py-12 text-center text-txsec">
                <span className="grid size-12 place-items-center rounded-2xl bg-bgsec text-pri"><PhoneMissed size={21} aria-hidden /></span>
                <p>{filter === "all" ? "No calls yet." : "No calls match this filter."}</p>
                {filter !== "all" && <button type="button" className={`${textButton} text-pri`} onClick={() => dispatch(historyFilterChanged("all"))}>Show all calls</button>}
              </div>}
            {groupByDay(history.items).map(([day, group]) => (
              <section key={day} aria-label={group.title} className="space-y-2">
                <h2 className="px-1 text-xs font-semibold text-txsec sm:text-sm">{group.title}</h2>
                <ul className="divide-y divide-borderhl/25 rounded-2xl border border-borderhl/35 bg-bgsec/45">
                  {group.items.map((item) => {
                    const name = item.otherParticipant.name ?? "Unknown contact";
                    const Direction = item.direction === "incoming" ? ArrowDownLeft : ArrowUpRight;
                    const Media = item.type === "video" ? Video : Phone;
                    const callback = historyAudioCallback(item);
                    const canCall = !!callback && socketConnected && !callUnavailable;
                    return (
                      <li key={item.callId} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-1 p-1.5 sm:gap-x-3 sm:p-2">
                        <button type="button" onClick={() => {
                          listScrollTop.current = scrollPane.current?.scrollTop ?? 0;
                          setConfirmId(null);
                          setDetailsId(item.callId);
                        }}
                          className={`group flex min-w-0 items-center gap-2 rounded-xl p-1.5 text-left transition-colors hover:bg-borderhl/20 sm:gap-3 sm:p-2 ${focus}`}>
                          <Avatar key={item.otherParticipant.pic} item={item} />
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-sm font-semibold sm:text-base">{name}</span>
                            <span className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-txsec">
                              <span className="inline-flex items-center gap-1">
                                <Direction size={14} aria-hidden className={item.status === "missed" ? "text-danger" : "text-pri"} />
                                {item.direction === "incoming" ? "Incoming" : "Outgoing"}
                              </span>
                              <span className={`rounded-full px-2 py-0.5 font-medium ${statusColor[item.status]}`}>{statusText[item.status]}</span>
                              <span className="inline-flex items-center gap-1"><Media size={13} aria-hidden />{item.type === "audio" ? "Audio" : "Video"}</span>
                            </span>
                            <span className="mt-1 flex flex-wrap items-center gap-x-2 text-xs tabular-nums text-txsec">
                              <time dateTime={item.initiatedAt} title={dateTime(item.initiatedAt)}>{shortTime.format(new Date(item.initiatedAt))}</time>
                              {item.connectedAt && <span className="inline-flex items-center gap-1"><Clock size={12} aria-hidden />{duration(item.durationSeconds)}</span>}
                            </span>
                          </span>
                          <ChevronRight size={16} aria-hidden className="hidden shrink-0 text-txsec group-hover:text-txpri sm:block" />
                        </button>
                        <div className="flex items-center gap-0.5 sm:gap-2">
                          <button type="button" className={`${iconButton} bg-pri/12 text-pri enabled:hover:bg-pri/25`} disabled={!canCall}
                            aria-label={item.type === "video" ? "Video callbacks unavailable" : `Call ${name}`}
                            title={item.type === "video" ? "Video callbacks unavailable" : "Audio callback"}
                            onClick={() => { if (callback) dispatch(callback); }}>
                            <Media size={17} aria-hidden />
                          </button>
                          <button type="button" className={`${iconButton} text-txsec enabled:hover:bg-danger/10 enabled:hover:text-danger`} disabled={!!history.deleting[item.callId]}
                            aria-label={`Delete call with ${name} from history`} onClick={() => setConfirmId(item.callId)}>
                            <Trash2 size={17} aria-hidden />
                          </button>
                        </div>
                        {confirming?.callId === item.callId && (
                          <div className="col-span-2 mt-1 flex flex-wrap items-center gap-2 rounded-xl border border-danger/20 bg-danger/5 px-3 py-2 text-sm">
                            <span className="flex-1">Delete from your history?</span>
                            <button type="button" className={textButton} onClick={() => setConfirmId(null)}>Cancel</button>
                            <button type="button" className={`${textButton} text-danger`} onClick={() => remove(item.callId)}>Delete</button>
                          </div>
                        )}
                      </li>
                    );
                  })}
                </ul>
              </section>
            ))}
            {history.hasMore && history.nextCursor && (
              <div ref={moreTarget} className="py-4 text-center">
                <button type="button" className={textButton} disabled={!!history.pending}
                  onClick={() => {
                    paginationProgress.current.scrollTop = scrollPane.current?.scrollTop ?? 0;
                    paginationProgress.current.underfillUsed = true;
                    load(history.nextCursor);
                  }}>
                  {history.loadingMore ? "Loading more…" : "Load more"}
                </button>
              </div>
            )}
          </div>
        )}
      </div>
    </section>
  );
}
