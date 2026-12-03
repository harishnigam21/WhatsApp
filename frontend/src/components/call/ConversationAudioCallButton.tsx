"use client";

import { Phone } from "lucide-react";
import { useAppDispatch, useAppSelector } from "@/redux/Store";
import { initiateAudioCall, isActiveCall } from "@/redux/callActions";

export default function ConversationAudioCallButton({ receiverId }: { receiverId: string }) {
  const dispatch = useAppDispatch();
  const unavailable = useAppSelector(({ call, socket }) =>
    !socket.isConnected || call.isRequestingMedia || isActiveCall(call.status));
  return (
    <button type="button" title="Audio call" aria-label="Start audio call" disabled={unavailable}
      className="grid size-11 shrink-0 place-items-center rounded-full hover:bg-borderhl/30 focus-visible:outline-2 focus-visible:outline-pri"
      onClick={() => dispatch(initiateAudioCall(receiverId))}>
      <Phone size={20} aria-hidden />
    </button>
  );
}
