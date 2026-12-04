"use client";

import { X } from "lucide-react";
import { useEffect, useId, useRef, useState, type RefObject } from "react";

export const reactionChoices = [
  { emoji: "👍", label: "Thumbs up" },
  { emoji: "❤️", label: "Heart" },
  { emoji: "😂", label: "Laugh" },
  { emoji: "😮", label: "Surprised" },
  { emoji: "😢", label: "Sad" },
  { emoji: "🙏", label: "Folded hands" },
] as const;

export type ReactionEmoji = (typeof reactionChoices)[number]["emoji"];
type ActionKind = "reaction" | "report";

export default function MessageActionDialog({ kind, ownReaction, onClose, onReact, onReport, returnFocus }: {
  kind: ActionKind;
  ownReaction?: string;
  onClose: () => void;
  onReact: (emoji: ReactionEmoji | null) => Promise<string | null>;
  onReport: (reason: string) => Promise<string | null>;
  returnFocus: RefObject<HTMLButtonElement | null>;
}) {
  const titleId = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const pending = useRef(false);
  const [busy, setBusy] = useState(false);
  const [reason, setReason] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    const element = dialog.current;
    if (!element) return;
    element.showModal();
    const initialFocus = kind === "report"
      ? element.querySelector("textarea")
      : element.querySelector<HTMLButtonElement>('[aria-pressed="true"], [aria-pressed]');
    initialFocus?.focus();
    return () => {
      element.close();
      returnFocus.current?.focus();
    };
  }, [kind, returnFocus]);

  const close = () => {
    if (!pending.current) onClose();
  };

  const submit = async (action: () => Promise<string | null>) => {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    setError("");
    try {
      const failure = await action();
      if (failure) setError(failure);
      else onClose();
    } finally {
      pending.current = false;
      setBusy(false);
    }
  };

  return (
    <dialog
      ref={dialog}
      aria-labelledby={titleId}
      onCancel={(event) => { event.preventDefault(); close(); }}
      onClick={(event) => event.stopPropagation()}
      className="m-auto w-[calc(100%-2rem)] max-w-sm rounded-2xl border border-borderhl/40 bg-bgtri p-4 text-txpri shadow-2xl backdrop:bg-black/60"
    >
      <header className="mb-3 flex items-center justify-between gap-3">
        <h2 id={titleId} className="font-semibold">{kind === "reaction" ? "React to message" : "Report message"}</h2>
        <button type="button" aria-label="Close dialog" disabled={busy} onClick={close} className="rounded-full p-1.5 hover:bg-bgsec disabled:opacity-50">
          <X size={18} aria-hidden />
        </button>
      </header>
      {kind === "reaction" ? (
        <>
          <div className="grid grid-cols-6 gap-1" aria-label="Reactions" role="group">
            {reactionChoices.map(({ emoji, label }) => (
              <button
                key={emoji}
                type="button"
                aria-label={label}
                aria-pressed={emoji === ownReaction}
                disabled={busy}
                onClick={() => void submit(() => onReact(emoji === ownReaction ? null : emoji))}
                className="rounded-xl border border-transparent py-2 text-xl hover:bg-bgsec focus-visible:outline-2 focus-visible:outline-pri aria-pressed:border-pri/55 aria-pressed:bg-pri/15 disabled:opacity-50"
              >
                {emoji}
              </button>
            ))}
          </div>
          {ownReaction && <button type="button" disabled={busy} onClick={() => void submit(() => onReact(null))} className="mt-3 rounded-lg px-2 py-1 text-sm text-txsec hover:bg-bgsec disabled:opacity-50">Remove reaction</button>}
        </>
      ) : (
        <form onSubmit={(event) => {
          event.preventDefault();
          if (reason.trim()) void submit(() => onReport(reason.trim()));
        }} className="space-y-3">
          <label className="block text-sm font-medium">
            Reason for reporting
            <textarea required maxLength={500} rows={4} value={reason} onChange={(event) => setReason(event.target.value)} className="mt-2 block w-full rounded-xl border border-borderhl/40 bg-bgsec px-3 py-2 focus:outline-2 focus:outline-pri" />
          </label>
          <div className="flex justify-end">
            <button type="submit" disabled={busy || !reason.trim()} className="rounded-xl bg-pri px-4 py-2 text-sm font-semibold text-on-pri disabled:opacity-50">
              {busy ? "Submitting…" : "Submit report"}
            </button>
          </div>
        </form>
      )}
      {error && <p role="alert" className="mt-3 text-sm text-danger">{error}</p>}
    </dialog>
  );
}
