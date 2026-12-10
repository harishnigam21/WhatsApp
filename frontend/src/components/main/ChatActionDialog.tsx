import { useChatManagement } from "@/hooks/useChatManagement";
import { useEffect, useId, useRef, useState } from "react";

export type ChatAction = "save" | "clear" | "delete";

export default function ChatActionDialog({ action, contactId, label, onClose }: {
  action: ChatAction;
  contactId: string;
  label: string;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const [name, setName] = useState("");
  const [failed, setFailed] = useState(false);
  const { saveContact, removeHistory, busy } = useChatManagement(contactId);
  const title = action === "save" ? "Save contact" : action === "clear" ? "Clear chat" : "Delete conversation";

  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);

  return (
    <dialog
      ref={dialog}
      aria-labelledby={titleId}
      onCancel={(event) => { event.preventDefault(); if (!busy) onClose(); }}
      onClick={(event) => event.stopPropagation()}
      onContextMenu={(event) => event.stopPropagation()}
      className="m-auto w-[calc(100%-2rem)] max-w-sm rounded-2xl border border-borderhl/40 bg-bgpri p-5 text-txpri backdrop:bg-black/60"
    >
      <form className="space-y-4" onSubmit={async (event) => {
        event.preventDefault();
        if (busy || (action === "save" && !name.trim())) return;
        setFailed(false);
        const success = action === "save" ? await saveContact(name) : await removeHistory(action);
        if (success) onClose();
        else setFailed(true);
      }}>
        <h2 id={titleId} className="text-lg font-semibold">{title}</h2>
        <p className="break-words text-sm text-txsec">{label}</p>
        {action === "save" ? (
          <label className="block text-sm">
            Contact name
            <input autoFocus required maxLength={80} value={name} onChange={(event) => setName(event.target.value)} className="mt-2 w-full rounded-xl border border-borderhl/40 bg-bgsec px-3 py-2" />
          </label>
        ) : (
          <p className="text-sm text-txsec">
            {action === "clear" ? "Remove your message history and keep the conversation in your chat list." : "Remove the conversation and its message history from your chat list."} Other participants keep their messages.
          </p>
        )}
        {failed && <p role="alert" className="text-sm text-danger">Couldn’t complete the action. Try again.</p>}
        <div className="flex justify-end gap-2">
          <button type="button" disabled={busy} onClick={onClose} className="rounded-xl px-3 py-2 text-sm hover:bg-bgsec">Cancel</button>
          <button type="submit" disabled={busy || (action === "save" && !name.trim())} className={`rounded-xl px-3 py-2 text-sm font-semibold disabled:opacity-50 ${action === "save" ? "bg-pri text-on-pri" : "bg-red-700 text-white"}`}>{title}</button>
        </div>
      </form>
    </dialog>
  );
}
