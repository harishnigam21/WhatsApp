"use client";

import useApi from "@/hooks/useApi";
import { setSelectedContactLoading } from "@/redux/slices/ChatSlice";
import { useAppDispatch } from "@/redux/Store";
import { UserMinus, UserRound } from "lucide-react";
import DeleteContactDialog from "./DeleteContactDialog";
import Image from "next/image";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState } from "react";

type LookupResult = {
  user: { id: string } | null;
  contact: { id: string; name: string | null; pic: string | null } | null;
};

export default function PhoneLookup({
  phone,
  onOpen,
  allowDelete = false,
}: {
  phone: string;
  onOpen?: () => void;
  allowDelete?: boolean;
}) {
  const { sendRequest } = useApi<LookupResult>();
  const [result, setResult] = useState<LookupResult | null>(null);
  const [error, setError] = useState("");
  const [failedPic, setFailedPic] = useState<string>();
  const [attempt, setAttempt] = useState(0);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const dispatch = useAppDispatch();
  const router = useRouter();
  const pathname = usePathname();

  useEffect(() => {
    let active = true;
    const timer = window.setTimeout(async () => {
      const response = await sendRequest("api/contacts/lookup", "POST", { phone });
      if (!active) return;
      if (response.success && response.data) {
        setResult(response.data);
      } else {
        setError(response.status === 429
          ? "Too many lookups. Try again in a minute."
          : "Couldn’t look up this number. Try again.");
      }
    }, 400);

    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [attempt, phone, sendRequest]);

  const openResult = () => {
    const chatId = result?.user?.id ?? result?.contact?.id;
    if (chatId) {
      const path = `/c=${chatId}`;
      if (pathname !== path) {
        dispatch(setSelectedContactLoading(true));
        router.push(path);
      }
    } else {
      router.push(`/invite/${phone.slice(1)}`);
    }
    onOpen?.();
  };

  const pic = result?.contact?.pic;
  const name = result?.contact?.name;
  return (
    <div className="mx-3 my-1 flex flex-wrap items-center gap-x-3 gap-y-1 rounded-xl bg-bgsec px-3 py-2 text-sm">
      <div className="grid size-10 shrink-0 place-items-center overflow-hidden rounded-full bg-pri/15 text-pri">
        {pic && pic !== failedPic ? (
          <Image src={pic} alt="" width={40} height={40} className="size-full object-cover" onError={() => setFailedPic(pic)} />
        ) : <UserRound size={20} aria-hidden />}
      </div>
      <div className="min-w-0 flex-1">
        {name && <p className="truncate font-medium">{name}</p>}
        <p className="tabular-nums text-txsec">{phone}</p>
      </div>
      {result || error ? (
        <button
          type="button"
          onClick={result ? openResult : () => {
            setError("");
            setAttempt((value) => value + 1);
          }}
          className="rounded-lg px-2 py-1 font-semibold text-pri hover:bg-borderhl/25"
        >
          {result ? (result.user ? "Message" : "Send invite") : "Retry"}
        </button>
      ) : <span role="status" className="text-txsec">Searching…</span>}
      {allowDelete && result?.contact && <button type="button" aria-label="Delete contact" title="Delete contact"
        onClick={() => setConfirmDelete(true)} className="rounded-full p-2 text-txsec hover:bg-borderhl/30 hover:text-danger">
        <UserMinus size={17} aria-hidden />
      </button>}
      {confirmDelete && <DeleteContactDialog phone={phone} name={name || phone} onClose={() => setConfirmDelete(false)}
        onDeleted={() => setResult((current) => current && { ...current, contact: null })} />}
      {error && <p role="alert" className="basis-full whitespace-normal text-txsec">{error}</p>}
    </div>
  );
}
