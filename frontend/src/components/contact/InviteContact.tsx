"use client";

import {
  clearSelectedContact,
  setRightPartActive,
} from "@/redux/slices/ChatSlice";
import { setInviteTemplate } from "@/redux/slices/LayoutSlice";
import { useAppDispatch, useAppSelector } from "@/redux/Store";
import { ArrowLeft, Copy, MessageSquare, Share2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import useApi from "@/hooks/useApi";

export interface InviteRecipient {
  name?: string;
  fullPhone: string;
}

const flightPath =
  "M28 90 C28 48 76 48 100 90 C124 132 172 132 172 90 C172 48 124 48 100 90 C76 132 28 132 28 90";

function InviteIllustration() {
  return (
    <svg
      aria-hidden
      viewBox="0 0 240 190"
      fill="none"
      className="mx-auto h-36 w-full max-w-56 text-pri sm:h-40"
    >
      <path
        d={flightPath}
        transform="rotate(-38 100 90)"
        stroke="currentColor"
        strokeWidth="3"
        strokeDasharray="6 5"
        opacity=".8"
      />
      <g stroke="currentColor" strokeWidth="5" strokeLinecap="round">
        <circle
          cx="84"
          cy="65"
          r="17"
          className="motion-safe:animate-light-bounce"
        />
        <path d="M50 133 C50 108 65 96 84 96 C103 96 118 108 118 133" />
        <path
          d="M135 106 H169 M152 89 V123"
          className="motion-safe:animate-pulse"
        />
      </g>
      <g transform="rotate(-38 100 90)" className="motion-reduce:hidden">
        <g>
          <animateMotion
            dur="5s"
            repeatCount="indefinite"
            rotate="auto"
            path={flightPath}
          />
          <path
            d="M-10 -6 L13 0 L-10 6 L-5 0 Z"
            fill="currentColor"
            stroke="currentColor"
          />
        </g>
      </g>
    </svg>
  );
}

function invitationUrl(origin: string, token: string) {
  let appOrigin = origin;
  try {
    const url = new URL(process.env.NEXT_PUBLIC_APP_ORIGIN || origin);
    if (url.protocol === "http:" || url.protocol === "https:") {
      appOrigin = url.origin;
    }
  } catch {
    // Fall back to the current web app if deployment configuration is missing or invalid.
  }
  const url = new URL("/login", appOrigin);
  url.searchParams.set("invite", token);
  return url.href;
}

export default function InviteContact({
  recipient,
}: {
  recipient?: InviteRecipient | null;
}) {
  const [issued, setIssued] = useState<{ phone: string; url: string } | null>(null);
  const [issueFailed, setIssueFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [canShare, setCanShare] = useState(false);
  const [feedback, setFeedback] = useState("");
  const [showCopyField, setShowCopyField] = useState(false);
  const visible = useAppSelector((store) => store.layout.mainLayout.rightpart);
  const dispatch = useAppDispatch();
  const router = useRouter();
  const { sendRequest } = useApi<{ token: string }>();
  const phone = recipient?.fullPhone?.replace(/[\s()-]/g, "") ?? "";
  const smsNumber = /^\+[1-9]\d{6,14}$/.test(phone) ? phone : "";
  const link = issued?.phone === smsNumber ? issued.url : "";

  useEffect(() => {
    setCanShare(typeof navigator.share === "function");
  }, []);
  useEffect(() => {
    if (!visible) return;
    let active = true;
    void sendRequest("api/chat/invitations", "POST", smsNumber ? { phone: smsNumber } : {}).then((result) => {
      if (!active) return;
      if (!result.success || !result.data?.token) {
        setIssueFailed(true);
        return;
      }
      setIssueFailed(false);
      setIssued({ phone: smsNumber, url: invitationUrl(window.location.origin, result.data.token) });
    });
    return () => { active = false; };
  }, [attempt, sendRequest, smsNumber, visible]);

  const appName = process.env.NEXT_PUBLIC_PROJECT_NAME || "the chat app";
  const label =
    recipient?.name?.trim() || recipient?.fullPhone || "this contact";
  const message = `Join me on ${appName}: ${link}`;
  const localLink =
    link && /^(localhost|127\.0\.0\.1|\[::1\])$/.test(new URL(link).hostname);

  const copyInvitation = async () => {
    try {
      await navigator.clipboard.writeText(message);
      setFeedback("Invitation copied.");
      setShowCopyField(false);
    } catch {
      setShowCopyField(true);
      setFeedback("Copy the invitation from the field below.");
    }
  };

  const shareInvitation = async () => {
    try {
      await navigator.share({ text: `Join me on ${appName}`, url: link });
      setFeedback("Invitation shared.");
    } catch (error) {
      if (error instanceof Error && error.name === "AbortError") return;
      await copyInvitation();
    }
  };

  function backToChats() {
    dispatch(setInviteTemplate(false));
    dispatch(setRightPartActive(false));
    dispatch(clearSelectedContact());
    router.replace("/");
  }

  if (!visible) return null;

  return (
    <section className="relative flex min-h-0 min-w-0 flex-1 flex-col items-center overflow-y-auto bg-chat-canvas px-4 py-12 md:py-6">
      <button
        type="button"
        aria-label="Back to chats"
        onClick={backToChats}
        className="absolute left-3 top-3 grid size-10 place-items-center rounded-full hover:bg-borderhl/25 md:hidden"
      >
        <ArrowLeft size={21} aria-hidden />
      </button>
      <div className="my-auto w-full max-w-sm space-y-4 rounded-3xl border border-borderhl/35 bg-chat-list p-5 text-center sm:p-7">
        <InviteIllustration />
        <div className="space-y-1">
          <h1 className="wrap-break-word text-xl font-semibold">Invite {label}</h1>
          <p className="text-sm text-txsec">
            {label === "this contact"
              ? "This contact hasn’t"
              : `${label} hasn’t`}{" "}
            joined yet. Share an invitation so you can chat here.
          </p>
          {recipient?.fullPhone && (
            <p className="pt-1 text-sm tabular-nums text-txsec">
              {recipient.fullPhone}
            </p>
          )}
        </div>
        <div className="grid gap-2">
          {!link && (issueFailed ? (
            <button type="button" className="text-sm font-semibold text-pri" onClick={() => {
              setIssueFailed(false);
              setAttempt((value) => value + 1);
            }}>Couldn’t create an invitation. Retry</button>
          ) : <p role="status" className="text-sm text-txsec">Preparing invitation…</p>)}
          {smsNumber && link && (
            <a
              href={`sms:${smsNumber}?body=${encodeURIComponent(message)}`}
              className="flex min-h-11 items-center justify-center gap-2 rounded-xl bg-pri px-4 text-sm font-semibold text-on-pri hover:brightness-110"
            >
              <MessageSquare size={17} aria-hidden /> Send by SMS
            </a>
          )}
          {canShare && (
            <button
              type="button"
              disabled={!link}
              onClick={() => void shareInvitation()}
              className="flex min-h-11 items-center justify-center gap-2 rounded-xl border border-borderhl/50 px-4 text-sm font-medium hover:bg-bgsec"
            >
              <Share2 size={17} aria-hidden /> Share invitation
            </button>
          )}
          <button
            type="button"
            disabled={!link}
            onClick={() => void copyInvitation()}
            className="flex min-h-11 items-center justify-center gap-2 rounded-xl border border-borderhl/50 px-4 text-sm font-medium hover:bg-bgsec"
          >
            <Copy size={17} aria-hidden /> Copy invitation
          </button>
        </div>
        {localLink && (
          <p className="text-xs text-txsec">
            This link points to localhost. Use the public app address to invite
            someone on another device.
          </p>
        )}
        {feedback && (
          <p role="status" className="text-sm text-txsec">
            {feedback}
          </p>
        )}
        {showCopyField && (
          <textarea
            readOnly
            aria-label="Invitation text"
            value={message}
            onFocus={(event) => event.currentTarget.select()}
            className="w-full rounded-lg border border-borderhl/50 bg-bgpri p-2 text-sm"
          />
        )}
      </div>
    </section>
  );
}
