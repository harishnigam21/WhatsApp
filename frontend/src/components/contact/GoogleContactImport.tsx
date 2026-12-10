"use client";

import { googleContactsScope, readGoogleContacts } from "@/utils/googleContacts";
import Script from "next/script";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";

type GoogleIdentity = {
  accounts: { oauth2: {
    initTokenClient(config: {
      client_id: string;
      scope: string;
      include_granted_scopes: boolean;
      callback: (response: { access_token?: string; error?: string }) => void;
      error_callback: (error: { type: string }) => void;
    }): { requestAccessToken: (options: { prompt: string }) => void };
  } };
};

const configuredClientId = process.env.NEXT_PUBLIC_GOOGLE_CONTACTS_CLIENT_ID?.trim();
const clientId = configuredClientId && /^[\w-]+\.apps\.googleusercontent\.com$/.test(configuredClientId)
  ? configuredClientId
  : undefined;
const identity = () => (window as Window & { google?: GoogleIdentity }).google?.accounts?.oauth2;

export default function GoogleContactImport({ countryCode, disabled, onImport }: {
  countryCode: string;
  disabled: boolean;
  onImport: (file: File) => Promise<void>;
}) {
  const [chrome, setChrome] = useState(false);
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const request = useRef<AbortController | null>(null);

  useEffect(() => {
    const agent = navigator.userAgent;
    const browser = navigator as Navigator & { brave?: unknown };
    setChrome(/\b(?:Chrome|CriOS)\//.test(agent) &&
      !/\b(?:Edg|EdgA|EdgiOS|OPR|OPT|SamsungBrowser|Vivaldi|YaBrowser)\//.test(agent) && !browser.brave);
    return () => request.current?.abort();
  }, []);

  if (!chrome) return null;

  const startImport = () => {
    const oauth = identity();
    if (!oauth || !clientId || request.current) return;
    const controller = new AbortController();
    request.current = controller;
    setBusy(true);
    setError("");
    const finish = (message = "") => {
      if (controller.signal.aborted || request.current !== controller) return;
      request.current = null;
      setBusy(false);
      setError(message);
    };

    try {
      oauth.initTokenClient({
        client_id: clientId,
        scope: googleContactsScope,
        include_granted_scopes: false,
        callback: async ({ access_token, error }) => {
          if (controller.signal.aborted) return;
          if (error || !access_token) {
            finish("Google Contacts access wasn’t granted.");
            return;
          }
          try {
            const file = await readGoogleContacts(access_token, countryCode, controller.signal);
            if (!controller.signal.aborted) await onImport(file);
            finish();
          } catch (failure) {
            finish(failure instanceof Error ? failure.message : "Couldn’t import Google Contacts.");
          }
        },
        error_callback: ({ type }) => finish(type === "popup_failed_to_open"
          ? "Allow pop-ups for this site to connect to Google."
          : "Google authorization didn’t complete. Try again."),
      }).requestAccessToken({ prompt: "select_account" });
    } catch {
      finish("Couldn’t open Google authorization. Try again.");
    }
  };

  return (
    <div className="mt-4">
      {clientId && <Script
        src="https://accounts.google.com/gsi/client"
        onReady={() => {
          const loaded = Boolean(identity());
          setReady(loaded);
          if (!loaded) setError("Couldn’t load Google authorization.");
        }}
        onError={() => setError("Couldn’t load Google authorization.")}
      />}
      <button type="button" disabled={!ready || disabled || busy} onClick={startImport}
        className="w-full rounded-full border border-borderhl px-4 py-2.5 font-medium enabled:hover:bg-pri/40 disabled:opacity-50">
        {busy ? "Importing Google Contacts…" : "Import from Google Contacts"}
      </button>
      {!clientId && <p className="px-2 pt-1 text-xs text-txsec">
        {configuredClientId
          ? "Google Contacts import requires a Google Web application OAuth client ID."
          : "Google Contacts import is unavailable on this deployment."}
      </p>}
      {clientId && <p className="px-2 pt-1 text-xs text-txsec">
        Import saves names and phone numbers to your account. <Link href="/privacy" className="text-pri underline">Privacy Policy</Link>
      </p>}
      {error && <p role="alert" className="px-2 pt-1 text-sm text-danger">{error}</p>}
    </div>
  );
}
