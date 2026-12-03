"use client";

import { Mic, MicOff, Phone, PhoneOff, UserRound } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import toast from "react-hot-toast";
import { useAppDispatch, useAppSelector } from "@/redux/Store";
import { acceptCall, cancelCall, endCall, isActiveCall, rejectCall, toggleMute } from "@/redux/callActions";
import type { CallState } from "@/redux/slices/CallSlice";
import CallDuration from "./CallDuration";
import CallAudioOutput from "./CallAudioOutput";

const outcomes: Partial<Record<CallState["status"], string>> = {
  ended: "Call ended", failed: "Call failed", missed: "Call unanswered",
  cancelled: "Call cancelled", rejected: "Call declined", busy: "Contact is busy",
};

const microphoneErrors = new Set([
  "Unable to access microphone", "Microphone permission denied", "No microphone device found",
  "Microphone is unavailable or could not be accessed", "Microphone configuration is not supported",
  "Microphone access was interrupted", "Microphone access is blocked",
]);

function CallAvatar({ pic }: { pic?: string | null }) {
  const [failed, setFailed] = useState(false);
  return pic && !failed
    // eslint-disable-next-line @next/next/no-img-element
    ? <img src={pic} alt="" className="size-14 shrink-0 rounded-full object-cover" onError={() => setFailed(true)} />
    : <span className="grid size-14 shrink-0 place-items-center rounded-full bg-borderhl/40 text-txsec"><UserRound size={26} aria-hidden /></span>;
}

function CallButton({ children, onClick, variant, disabled, pressed }: {
  children: ReactNode;
  onClick: () => void;
  variant: "answer" | "end" | "neutral";
  disabled?: boolean;
  pressed?: boolean;
}) {
  const color = variant === "answer" ? "bg-pri text-on-pri"
    : variant === "end" ? "bg-red-600 text-white" : "bg-borderhl/50 text-txpri";
  return <button type="button" onClick={onClick} disabled={disabled} aria-pressed={pressed}
    className={`flex min-h-11 items-center justify-center gap-2 rounded-full px-4 text-sm font-semibold hover:brightness-110 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-pri ${color}`}>
    {children}
  </button>;
}

export default function AudioCallInterface() {
  const dispatch = useAppDispatch();
  const call = useAppSelector((state) => state.call);
  const otherId = call.direction === "incoming" ? call.callerId : call.receiverId;
  const profile = useAppSelector(({ chat, callHistory }): {
    name: string | null;
    pic?: string | null;
    fullPhone?: string;
    phone?: string;
    phoneCode?: string;
  } | undefined => {
    if (!otherId || (!isActiveCall(call.status) && call.status !== "unavailable")) return;
    return (chat.selectedContact?._id === otherId ? chat.selectedContact : undefined)
      ?? chat.Contacts?.find((contact) => contact._id === otherId)
      ?? chat.activeContacts?.find((contact) => contact._id === otherId)
      ?? callHistory.items.find((item) => item.otherParticipant._id === otherId)?.otherParticipant;
  });
  const mobileNumber = profile?.fullPhone || (profile?.phone ? `${profile.phoneCode ?? ""}${profile.phone}` : undefined);
  const displayName = profile?.name?.trim() || mobileNumber?.trim();
  const announced = useRef<string | undefined>(undefined);
  useEffect(() => {
    const outcome = call.status === "unavailable"
      ? displayName ? `${displayName} is unavailable` : "This call couldn’t be connected"
      : outcomes[call.status];
    if (call.type !== "audio" || !outcome) {
      announced.current = undefined;
      return;
    }
    const key = `${call.callId ?? call.createdAt}:${call.status}:${call.endedAt}`;
    if (announced.current === key) return;
    announced.current = key;
    if (!call.error || !microphoneErrors.has(call.error)) toast(outcome);
  }, [call.callId, call.createdAt, call.endedAt, call.error, call.status, call.type, displayName]);

  if (call.type !== "audio" || !isActiveCall(call.status)) return null;

  const incoming = call.direction === "incoming" && call.status === "ringing";
  const outgoing = call.direction === "outgoing" && (call.status === "initiating" || call.status === "ringing");
  const connected = call.status === "connected";
  const signalingInterrupted = call.signalingStatus === "reconnecting" || call.remoteSignalingStatus === "disconnected";
  const recovering = signalingInterrupted || call.mediaRecoveryStatus !== "idle";
  const audioStillConnected = connected && signalingInterrupted && call.mediaConnectionState === "connected" &&
    (call.iceConnectionState === "connected" || call.iceConnectionState === "completed");
  const status = incoming ? call.isRequestingMedia ? "Answering…" : "Incoming audio call"
    : outgoing ? call.status === "ringing" ? "Ringing…" : "Calling…"
    : recovering ? "Reconnecting…" : connected ? "Connected" : "Connecting…";

  return (
    <section aria-label="Audio call"
      className="fixed inset-x-3 top-3 z-[60] mx-auto w-auto max-w-sm rounded-2xl border border-borderhl/50 bg-bgsec p-4 text-txpri shadow-xl">
      <div className="flex items-center gap-3">
        <CallAvatar key={profile?.pic ?? otherId} pic={profile?.pic} />
        <div className="min-w-0">
          <h2 className="truncate font-semibold">{displayName || "Unknown contact"}</h2>
          <p role="status" className="text-sm text-txsec">{status}</p>
          {audioStillConnected && <p className="text-sm text-txsec">Audio is still connected.</p>}
          {connected && call.connectedAt && <p aria-label="Call duration" className="mt-0.5 text-sm"><CallDuration connectedAt={call.connectedAt} /></p>}
        </div>
      </div>
      {incoming && call.error && <p role="alert" className="mt-2 text-sm text-danger">
        {microphoneErrors.has(call.error) ? call.error : "Could not answer. Check your microphone and try again."}
      </p>}
      <div className="mt-4 flex flex-wrap justify-end gap-2">
        {incoming ? (
          <>
            <CallButton variant="end" onClick={() => dispatch(rejectCall())}><PhoneOff size={17} aria-hidden />Decline</CallButton>
            <CallButton variant="answer" disabled={call.isRequestingMedia} onClick={() => dispatch(acceptCall())}><Phone size={17} aria-hidden />Accept</CallButton>
          </>
        ) : outgoing ? (
          <CallButton variant="end" onClick={() => dispatch(cancelCall())}><PhoneOff size={17} aria-hidden />Cancel</CallButton>
        ) : (
          <>
            {connected && <CallButton variant="neutral" pressed={call.isMuted} onClick={() => dispatch(toggleMute())}>
              {call.isMuted ? <MicOff size={17} aria-hidden /> : <Mic size={17} aria-hidden />}
              {call.isMuted ? "Unmute" : "Mute"}
            </CallButton>}
            <CallButton variant="end" onClick={() => dispatch(endCall())}><PhoneOff size={17} aria-hidden />End call</CallButton>
          </>
        )}
      </div>
      {connected && <CallAudioOutput key={call.callId} />}
    </section>
  );
}
