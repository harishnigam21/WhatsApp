"use client";

import useApi from "@/hooks/useApi";
import { setSelectedContactLoading } from "@/redux/slices/ChatSlice";
import { useAppDispatch } from "@/redux/Store";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState } from "react";

type LookupResult = { user: { id: string; name: string } | null };

export default function PhoneLookup({
  phone,
  onOpen,
}: {
  phone: string;
  onOpen?: () => void;
}) {
  const { sendRequest } = useApi<LookupResult>();
  const [result, setResult] = useState<LookupResult | null>(null);
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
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
    if (result?.user) {
      const path = `/c=${result.user.id}`;
      if (pathname !== path) {
        dispatch(setSelectedContactLoading(true));
        router.push(path);
      }
    } else {
      router.push(`/invite/${phone.slice(1)}`);
    }
    onOpen?.();
  };

  return (
    <div className="mx-3 my-1 flex flex-wrap items-center gap-x-3 gap-y-1 rounded-xl bg-bgsec px-3 py-2 text-sm">
      <div className="min-w-0 flex-1">
        {result?.user && <p className="truncate font-medium">{result.user.name}</p>}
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
      {error && <p role="alert" className="basis-full whitespace-normal text-txsec">{error}</p>}
    </div>
  );
}
