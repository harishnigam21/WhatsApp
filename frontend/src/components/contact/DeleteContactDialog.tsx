"use client";

import useApi from "@/hooks/useApi";
import { removeSavedContact, requestChatSync } from "@/redux/slices/ChatSlice";
import { store, useAppDispatch } from "@/redux/Store";
import { useEffect, useId, useRef, useState } from "react";
import toast from "react-hot-toast";

export default function DeleteContactDialog({ phone, name, onClose, onDeleted }: {
  phone: string;
  name: string;
  onClose: () => void;
  onDeleted?: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const descriptionId = useId();
  const dispatch = useAppDispatch();
  const { sendRequest, loading } = useApi();
  const [error, setError] = useState(false);

  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);

  async function deleteContact() {
    if (loading) return;
    setError(false);
    const result = await sendRequest("api/contacts", "DELETE", { phone });
    if (!result.success) {
      setError(true);
      return;
    }
    dispatch(removeSavedContact(phone));
    // Connected clients refresh when the server broadcasts chatChanged.
    if (!store.getState().socket.isConnected) {
      dispatch(requestChatSync(undefined));
    }
    toast.success("Contact deleted.");
    onDeleted?.();
    onClose();
  }

  return (
    <dialog ref={dialog} aria-labelledby={titleId} aria-describedby={descriptionId}
      onCancel={(event) => { event.preventDefault(); if (!loading) onClose(); }}
      onClick={(event) => event.stopPropagation()}
      onContextMenu={(event) => event.stopPropagation()}
      className="m-auto w-[calc(100%-2rem)] max-w-sm whitespace-normal rounded-2xl border border-borderhl/40 bg-bgpri p-5 text-txpri backdrop:bg-black/60">
      <h2 id={titleId} className="text-lg font-semibold">Delete contact?</h2>
      <p id={descriptionId} className="mt-2 break-words text-sm text-txsec">
        Remove {name || phone} from your saved contacts. You can still open any existing chat by phone number.
      </p>
      {error && <p role="alert" className="mt-2 text-sm text-danger">Couldn’t delete the contact. Try again.</p>}
      <div className="mt-5 flex justify-end gap-2">
        <button autoFocus type="button" disabled={loading} onClick={onClose} className="rounded-xl px-3 py-2 text-sm hover:bg-bgsec">Cancel</button>
        <button type="button" disabled={loading} onClick={() => void deleteContact()} className="rounded-xl bg-red-700 px-3 py-2 text-sm font-semibold text-white disabled:opacity-50">
          {loading ? "Deleting…" : "Delete contact"}
        </button>
      </div>
    </dialog>
  );
}
