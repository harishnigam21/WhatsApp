"use client";

import Link from "next/link";
import { ArrowLeft, Flag, RefreshCw } from "lucide-react";
import { useEffect, useState } from "react";
import useApi from "@/hooks/useApi";
import toast from "react-hot-toast";

const states = ["pending", "resolved", "dismissed"] as const;
type State = typeof states[number];
type Decision = Exclude<State, "pending">;
type Review = { note: string; decision: Decision; reviewer: string; reviewedAt: string; reportReason?: string };
type Report = {
  _id: string;
  reporter: string;
  reported: string;
  reporterName: string;
  reportedName: string;
  reason: string;
  createdAt: string;
  state: State;
  revision: number;
  lastReview?: Review;
};
export type ReportPage = { items: Report[]; next: string | null };

function ReportCard({ report, onReviewed, onRefresh }: {
  report: Report;
  onReviewed: () => void;
  onRefresh: () => void;
}) {
  const { sendRequest, loading } = useApi();
  const [note, setNote] = useState("");
  const [error, setError] = useState("");
  const [stale, setStale] = useState(false);
  const submit = async (decision: Decision) => {
    if (loading || !note.trim() || stale) return;
    setError("");
    const result = await sendRequest(`api/moderation/contact-reports/${encodeURIComponent(report._id)}`, "PATCH", {
      decision, revision: report.revision, note: note.trim(),
    });
    if (result.success) {
      toast.success(decision === "resolved" ? "Report resolved" : "Report dismissed");
      onReviewed();
    } else {
      setStale(result.status === 409);
      setError(result.error || "Couldn’t save the decision.");
    }
  };
  return (
    <article className="rounded-2xl border border-borderhl/40 bg-bgsec/50 p-4 sm:p-5">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <h2 className="wrap-break-word font-semibold">{report.reportedName}</h2>
          <p className="wrap-break-word text-xs text-txsec">{report.reported}</p>
        </div>
        <span className="rounded-full bg-borderhl/15 px-2.5 py-1 text-xs font-semibold capitalize text-txsec">{report.state}</span>
      </div>
      <dl className="mt-3 space-y-2 text-sm">
        <div><dt className="text-xs text-txsec">Reported by</dt><dd className="wrap-break-word">{report.reporterName} <span className="text-xs text-txsec">({report.reporter})</span></dd></div>
        <div><dt className="text-xs text-txsec">Submitted</dt><dd><time dateTime={report.createdAt}>{new Date(report.createdAt).toLocaleString()}</time></dd></div>
        <div className="rounded-xl bg-bgtri/70 p-3"><dt className="text-xs font-medium text-txsec">Report reason</dt><dd className="mt-1 wrap-break-word whitespace-pre-wrap">{report.reason}</dd></div>
      </dl>
      {report.lastReview && <div className="mt-3 space-y-1 border-t border-borderhl/30 pt-3 text-sm">
        <p className="text-xs font-medium capitalize text-txsec">{report.state === "pending" ? "Previous decision" : "Review decision"} · {report.lastReview.decision}</p>
        {report.state === "pending" && report.lastReview.reportReason && report.lastReview.reportReason !== report.reason &&
          <p className="wrap-break-word whitespace-pre-wrap text-txsec">Previously reported: {report.lastReview.reportReason}</p>}
        <p className="wrap-break-word whitespace-pre-wrap">{report.lastReview.note}</p>
        <p className="wrap-break-word text-xs text-txsec">
          {new Date(report.lastReview.reviewedAt).toLocaleString()} · {report.lastReview.reviewer}
        </p>
      </div>}
      {report.state === "pending" && (
        <div className="mt-4 space-y-3">
          <label className="block text-sm font-medium">
            Review note
            <textarea rows={2} maxLength={500} value={note} disabled={loading || stale} onChange={(event) => setNote(event.target.value)}
              className="mt-1 block w-full rounded-xl border border-borderhl/40 bg-bgtri px-3 py-2 font-normal focus-visible:outline-2 focus-visible:outline-pri disabled:opacity-60" />
          </label>
          {error && <p role="alert" className="text-sm text-danger">{error}</p>}
          <div className="flex flex-wrap justify-end gap-2">
            {stale ? <button type="button" onClick={onRefresh} className="rounded-xl bg-bgsec px-4 py-2 text-sm font-semibold">Refresh reports</button> : <>
              <button type="button" disabled={loading || !note.trim()} onClick={() => void submit("dismissed")}
                className="rounded-xl border border-borderhl/45 px-4 py-2 text-sm font-semibold hover:bg-borderhl/20 disabled:opacity-45">Dismiss</button>
              <button type="button" disabled={loading || !note.trim()} onClick={() => void submit("resolved")}
                className="rounded-xl bg-pri px-4 py-2 text-sm font-semibold text-on-pri disabled:opacity-45">{loading ? "Saving…" : "Resolve"}</button>
            </>}
          </div>
        </div>
      )}
    </article>
  );
}

export default function ModerationReview({ initial }: { initial: ReportPage }) {
  const [state, setState] = useState<State>("pending");
  const [reports, setReports] = useState(initial.items);
  const [next, setNext] = useState(initial.next);
  const [query, setQuery] = useState<{ state: State; cursor: string | null } | null>(null);
  const [error, setError] = useState("");
  const [status, setStatus] = useState<"ready" | "loading" | "error">("ready");
  const { sendRequest } = useApi<ReportPage>();
  const load = (target: State, cursor: string | null = null) => {
    if (target !== state) {
      setState(target);
      setReports([]);
      setNext(null);
    }
    setError("");
    setStatus("loading");
    setQuery({ state: target, cursor });
  };
  useEffect(() => {
    if (!query) return;
    let active = true;
    const params = new URLSearchParams({ state: query.state });
    if (query.cursor) params.set("cursor", query.cursor);
    void sendRequest(`api/moderation/contact-reports?${params}`).then(({ success, data, error }) => {
      if (!active) return;
      if (!success || !data || !Array.isArray(data.items)) {
        setError(error || "Couldn’t load reports.");
        setStatus("error");
        return;
      }
      setReports((previous) => query.cursor ? [...previous, ...data.items] : data.items);
      setNext(data.next);
      setStatus("ready");
    });
    return () => { active = false; };
  }, [query, sendRequest]);

  return (
    <main className="mx-auto w-full max-w-3xl px-4 py-6 sm:px-6">
      <Link href="/" className="inline-flex items-center gap-2 rounded-lg px-2 py-1.5 text-sm font-medium text-txsec hover:bg-bgsec"><ArrowLeft size={17} aria-hidden /> Back to chats</Link>
      <div className="my-4 flex flex-wrap items-center justify-between gap-3">
        <h1 className="flex items-center gap-3 text-2xl font-semibold"><Flag size={23} className="text-pri" aria-hidden /> Contact reports</h1>
        <button type="button" aria-label="Refresh reports" disabled={status === "loading"} onClick={() => load(state)} className="rounded-full p-2 text-txsec hover:bg-bgsec disabled:opacity-50"><RefreshCw size={18} aria-hidden /></button>
      </div>
      <div role="group" aria-label="Report status" className="mb-5 flex flex-wrap gap-2">
        {states.map((tab) => <button key={tab} type="button" aria-pressed={state === tab} onClick={() => { if (tab !== state) load(tab); }}
          className="rounded-full border border-borderhl/40 px-3.5 py-2 text-sm font-medium capitalize hover:bg-bgsec aria-pressed:border-pri/40 aria-pressed:bg-pri/15 aria-pressed:text-pri">{tab}</button>)}
      </div>
      <div className="space-y-3" aria-busy={status === "loading"}>
        {reports.map((report) => <ReportCard key={`${report._id}:${report.revision}`} report={report}
          onReviewed={() => setReports((current) => current.filter(({ _id }) => _id !== report._id))}
          onRefresh={() => load(state)} />)}
        {status === "ready" && !reports.length && <p className="rounded-2xl border border-dashed border-borderhl/40 px-4 py-10 text-center text-sm text-txsec">No {state} contact reports.</p>}
        {status === "loading" && <p role="status" className="text-sm text-txsec">Loading reports…</p>}
        {status === "error" && <div role="alert" className="flex items-center gap-3 text-sm"><span className="text-danger">{error}</span>
          <button type="button" className="font-medium text-pri" onClick={() => load(state, query?.cursor)}>Retry</button></div>}
        {status === "ready" && next && <button type="button" className="rounded-xl bg-bgsec px-4 py-2 text-sm font-semibold text-pri" onClick={() => load(state, next)}>Load more</button>}
      </div>
    </main>
  );
}
