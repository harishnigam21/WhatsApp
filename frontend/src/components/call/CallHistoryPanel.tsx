"use client";

import { ArrowDownLeft, ArrowUpRight, Phone, Trash2, UserRound, Video } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { useAppDispatch, useAppSelector } from "@/redux/Store";
import { historyAudioCallback } from "@/redux/callActions";
import {
  historyFilterChanged, historyViewClosed, loadCallDetails, loadCallHistory, removeCallHistory,
} from "@/redux/slices/CallHistorySlice";
import type { HistoryFilter, HistoryItem } from "@/services/calling/callHistoryApi";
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
const iconButton = "rounded-full p-2.5 text-txsec hover:bg-borderhl/30 hover:text-txpri disabled:hover:bg-transparent";
const textButton = "rounded-full px-4 py-2 text-sm font-medium hover:bg-borderhl/30";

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

function Avatar({ item }: { item: HistoryItem }) {
  const [failed, setFailed] = useState(false);
  const pic = item.otherParticipant.pic;
  if (!pic || failed) {
    return <span className="grid size-11 shrink-0 place-items-center rounded-full bg-bgsec text-txsec"><UserRound size={22} aria-hidden /></span>;
  }
  return (
    // Profile photos use the same remote URLs as chat avatars.
    // eslint-disable-next-line @next/next/no-img-element
    <img src={pic} alt="" className="size-11 shrink-0 rounded-full object-cover" onError={() => setFailed(true)} />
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
    ["Status", statusText[call.status]],
    ["Type", call.type === "audio" ? "Audio" : "Video"],
    ["Initiated", dateTime(call.initiatedAt)],
    ["Answered", dateTime(call.answeredAt)],
    ["Connected", dateTime(call.connectedAt)],
    ["Ended", dateTime(call.endedAt)],
    ["Duration", call.connectedAt ? duration(call.durationSeconds) : "—"],
  ];
  return (
    <article className="space-y-5 py-4">
      <button className={textButton} type="button" onClick={onBack}>Back to calls</button>
      <div className="flex items-center gap-3">
        <Avatar key={item.otherParticipant.pic} item={item} />
        <h2 className="text-xl font-semibold break-all">{item.otherParticipant.name ?? "Unknown contact"}</h2>
      </div>
      {error ? (
        <div className="flex items-center gap-2 text-sm text-txsec" role="alert">
          <span>{error}</span>
          <button className={textButton} type="button" onClick={() => { setError(""); retry(attempt + 1); }}>Retry</button>
        </div>
      ) : !detail && <p className="text-sm text-txsec" role="status">Checking call details…</p>}
      <dl className="divide-y divide-borderhl/40 rounded-xl border border-borderhl/40">
        {fields.map(([label, value]) => (
          <div key={label} className="flex flex-wrap justify-between gap-2 px-4 py-3 text-sm">
            <dt className="text-txsec">{label}</dt><dd>{value}</dd>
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
  const confirming = history.items.find((item) => item.callId === confirmId);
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
      <div className="mx-auto w-full max-w-3xl px-4 pb-8 sm:px-6">
        <header className="sticky top-0 z-10 mb-2 border-b border-borderhl/40 bg-bgtri">
          <div className="flex items-center justify-between gap-4 py-4">
            <h1 className="text-2xl font-semibold">Calls</h1>
            <Link href="/" className={`${textButton} min-[768px]:hidden`}>Back to chats</Link>
          </div>
          {!selected && (
            <div className="flex flex-wrap gap-2 pb-4" role="group" aria-label="Filter calls">
              {filters.map(({ value, label }) => (
                <button key={value} type="button" aria-pressed={filter === value}
                  className={`${textButton} ${filter === value ? "bg-pri/20 text-pri" : "bg-bgsec text-txsec"}`}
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
          <>
            {history.error && (
              <div className="flex items-center justify-between gap-2 rounded-xl bg-bgsec px-4 py-2 text-sm" role="alert">
                <span>{history.error}</span>
                <button type="button" className={textButton} onClick={() => load(history.errorCursor)}>Retry</button>
              </div>
            )}
            {history.deletionError && <p className="py-2 text-sm text-txsec" role="alert">{history.deletionError}</p>}
            {!history.loaded && !history.error && (
              <div aria-label="Loading calls" role="status" className="space-y-2">
                {[1, 2, 3].map((id) => <div key={id} className="h-16 animate-pulse rounded-xl bg-bgsec" />)}
              </div>
            )}
            {history.loaded && history.items.length === 0 && !history.error &&
              <p className="py-10 text-center text-txsec">{filter === "all" ? "No calls yet." : "No calls match this filter."}</p>}
            {history.items.length > 0 && (
              <ul className="divide-y divide-borderhl/40">
                {history.items.map((item) => {
                  const name = item.otherParticipant.name ?? "Unknown contact";
                  const Direction = item.direction === "incoming" ? ArrowDownLeft : ArrowUpRight;
                  const Media = item.type === "video" ? Video : Phone;
                  const callback = historyAudioCallback(item);
                  const canCall = !!callback && socketConnected && !callUnavailable;
                  return (
                    <li key={item.callId} className="flex flex-wrap items-center gap-2 py-2 sm:flex-nowrap">
                      <button type="button" onClick={() => { setConfirmId(null); setDetailsId(item.callId); }}
                        className="flex min-w-0 flex-1 items-center gap-3 rounded-lg p-2 text-left hover:bg-borderhl/20">
                        <Avatar key={item.otherParticipant.pic} item={item} />
                        <span className="min-w-0">
                          <span className="block truncate font-medium">{name}</span>
                          <span className="flex flex-wrap items-center gap-x-2 gap-y-0.5 whitespace-normal text-sm text-txsec">
                            <span className="flex items-center gap-1"><Direction size={15} aria-hidden />{item.direction === "incoming" ? "Incoming" : "Outgoing"}</span>
                            <span>{statusText[item.status]}</span>
                            <span className="flex items-center gap-1"><Media size={14} aria-hidden />{item.type === "audio" ? "Audio" : "Video"}</span>
                            <span>{dateTime(item.initiatedAt)}</span>
                            {item.connectedAt && <span>{duration(item.durationSeconds)}</span>}
                          </span>
                        </span>
                      </button>
                      <button type="button" className={iconButton} disabled={!canCall}
                        aria-label={item.type === "video" ? "Video callbacks unavailable" : `Call ${name}`}
                        title={item.type === "video" ? "Video callbacks unavailable" : "Audio callback"}
                        onClick={() => { if (callback) dispatch(callback); }}>
                        <Phone size={19} aria-hidden />
                      </button>
                      <button type="button" className={iconButton} disabled={!!history.deleting[item.callId]}
                        aria-label={`Delete call with ${name} from history`} onClick={() => setConfirmId(item.callId)}>
                        <Trash2 size={19} aria-hidden />
                      </button>
                      {confirming?.callId === item.callId && (
                        <div className="flex w-full flex-wrap items-center gap-2 rounded-lg bg-bgsec p-2 text-sm sm:w-auto">
                          <span>Delete from your history?</span>
                          <button type="button" className={textButton} onClick={() => setConfirmId(null)}>Cancel</button>
                          <button type="button" className={`${textButton} text-red-300`} onClick={() => remove(item.callId)}>Delete</button>
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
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
          </>
        )}
      </div>
    </section>
  );
}
