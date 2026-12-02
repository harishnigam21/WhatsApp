"use client";
import { webRTCService } from "@/services/webrtc/WebRTCService";
import { useDispatch, useSelector } from "react-redux";
import {
  initiateCall,
  acceptCall,
  rejectCall,
  cancelCall,
  endCall,
  simulateIceRestart,
} from "@/redux/callActions";
import { CallState, resetCall } from "@/redux/slices/CallSlice";
import { toggleMute } from "@/redux/callActions";
import { Mic, MicOff } from "lucide-react";
import CallDuration from "./CallDuration";
import CallStats from "./CallStats";
import { socket } from "@/redux/socketMiddleware";

interface Props {
  receiverId?: string;
}

export default function CallTestPanel({ receiverId }: Props) {
  const dispatch = useDispatch();

  const call = useSelector((state: { call: CallState }) => state.call);

  const isActive = [
    "initiating",
    "ringing",
    "connecting",
    "connected",
  ].includes(call.status);

  return (
    <div
      className="fixed bottom-4 right-4 z-50 w-72
      rounded-xl border border-gray-600 bg-neutral-900
      p-4 text-white shadow-xl"
    >
      {call.connectedAt && (
        <p className="text-sm">
          Established call duration:{" "}
          <CallDuration connectedAt={call.connectedAt} endedAt={call.endedAt} />
        </p>
      )}
      <h2 className="mb-3 font-semibold">Call Testing Panel</h2>

      <div className="space-y-1 text-xs break-all">
        <p>Call status: {call.status}</p>
        <p>Direction: {call.direction || "-"}</p>
        <p>Type: {call.type || "-"}</p>
        <p>Call ID: {call.callId || "-"}</p>
        <p>Caller: {call.callerId || "-"}</p>
        <p>Receiver: {call.receiverId || "-"}</p>
        <p>Error: {call.error || "-"}</p>
      </div>
      {call.isRequestingMedia && (
        <p className="text-sm text-yellow-400">
          Waiting for microphone permission...
        </p>
      )}
      <div className="flex items-center gap-2">
        <span>Local signaling:</span>
        <span
          className={
            call.signalingStatus === "connected"
              ? "text-green-500"
              : call.signalingStatus === "reconnecting"
                ? "text-yellow-500"
                : "text-red-500"
          }
        >
          {call.signalingStatus}
        </span>
      </div>
      <div className="space-y-1 text-xs">
        <p>Remote signaling: {call.remoteSignalingStatus}</p>
        <p>WebRTC: {call.mediaConnectionState}</p>
        <p>ICE: {call.iceConnectionState}</p>
        <p>SDP signaling: {call.sdpSignalingState}</p>
        <p>Negotiation generation: {call.negotiationGeneration}</p>
        <p>Media recovery: {call.mediaRecoveryStatus}</p>
        <p>ICE restart attempts: {call.iceRestartAttempts}</p>
        {call.mediaRecoveryFailure && <p>Last media failure: {call.mediaRecoveryFailure}</p>}
        {call.recoveryAttempt > 0 && <p>Recovery attempts: {call.recoveryAttempt}</p>}
        {call.recoveryFailure && <p>Recovery failure: {call.recoveryFailure}</p>}
      </div>
      <div className="mt-4 flex flex-wrap gap-2">
        {/* Initiate call */}
        {!isActive && receiverId && (
          <button
            className="rounded-md bg-green-600 px-3 py-2"
            onClick={() =>
              dispatch(
                initiateCall({
                  receiverId,
                  type: "audio",
                }),
              )
            }
          >
            Audio Call
          </button>
        )}

        {/* Incoming call */}
        {call.status === "ringing" && call.direction === "incoming" && (
          <>
            <button
              disabled={call.isRequestingMedia}
              onClick={() => dispatch(acceptCall())}
              className="rounded-md bg-green-600 px-3 py-2
    disabled:opacity-50"
            >
              {call.isRequestingMedia ? "Requesting microphone..." : "Accept"}
            </button>

            <button
              className="rounded-md bg-red-600 px-3 py-2"
              onClick={() => dispatch(rejectCall())}
            >
              Reject
            </button>
          </>
        )}

        {/* Outgoing call */}
        {["initiating", "ringing"].includes(call.status) && call.direction === "outgoing" && (
          <button
            className="rounded-md bg-red-600 px-3 py-2"
            onClick={() => dispatch(cancelCall())}
          >
            Cancel
          </button>
        )}

        {/* Accepted call */}
        {["connecting", "connected"].includes(call.status) && (
          <button
            className="rounded-md bg-red-600 px-3 py-2"
            onClick={() => dispatch(endCall())}
          >
            End Call
          </button>
        )}

        {/* Reset completed call */}
        {!isActive && call.status !== "idle" && (
          <button
            className="rounded-md bg-gray-600 px-3 py-2"
            onClick={() => dispatch(resetCall())}
          >
            Reset
          </button>
        )}
      </div>

      {call.status === "connected" && (
        <button
          onClick={() => dispatch(toggleMute())}
          className={`flex items-center justify-center
      gap-2 rounded-full px-4 py-3 ${
        call.isMuted ? "bg-white text-black" : "bg-neutral-700 text-white"
      }`}
        >
          {call.isMuted ? <MicOff /> : <Mic />}

          {call.isMuted ? "Unmute" : "Mute"}
        </button>
      )}

      {call.status === "connected" && (
        <button
          className="p-2 border rounded-full m-2"
          onClick={async () => {
            await webRTCService.playRemoteAudio();
          }}
        >
          Play Remote Audio
        </button>
      )}

      <button
        className="p-2 border rounded-full m-2"
        onClick={() => {
          socket?.io.engine?.close();
        }}
      >
        Simulate Transport Failure
      </button>
      {process.env.NODE_ENV === "development" && (
        <button
          className="p-2 border rounded-full m-2 disabled:opacity-50"
          disabled={call.status !== "connected" || call.mediaRecoveryStatus !== "idle"}
          onClick={() => dispatch(simulateIceRestart())}
        >
          Trigger ICE Restart
        </button>
      )}
      {process.env.NODE_ENV === "development" && call.callId &&
        (call.status === "connecting" || call.status === "connected") && (
        <CallStats key={call.callId} />
      )}
    </div>
  );
}
