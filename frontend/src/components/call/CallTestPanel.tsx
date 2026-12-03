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
  simulateMediaFailure,
} from "@/redux/callActions";
import { CallState, resetCall } from "@/redux/slices/CallSlice";
import { toggleMute } from "@/redux/callActions";
import { ChevronDown, ChevronUp, GripHorizontal, Mic, MicOff } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import CallDuration from "./CallDuration";
import CallStats from "./CallStats";
import { socket } from "@/redux/socketMiddleware";

interface Props {
  receiverId?: string;
}

interface Position {
  x: number;
  y: number;
}

function constrain(panel: HTMLDivElement, position: Position): Position {
  const board = panel.parentElement;
  if (!board) return position;

  return {
    x: Math.max(0, Math.min(position.x, board.clientWidth - panel.offsetWidth)),
    y: Math.max(0, Math.min(position.y, board.clientHeight - panel.offsetHeight)),
  };
}

const arrowMovement: Record<string, Position> = {
  ArrowLeft: { x: -16, y: 0 },
  ArrowRight: { x: 16, y: 0 },
  ArrowUp: { x: 0, y: -16 },
  ArrowDown: { x: 0, y: 16 },
};

export default function CallTestPanel({ receiverId }: Props) {
  const dispatch = useDispatch();
  const panelRef = useRef<HTMLDivElement>(null);
  const drag = useRef<{ pointerId: number; offset: Position } | null>(null);
  const [position, setPosition] = useState<Position | null>(null);
  const [dragging, setDragging] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const controlsId = useId();
  const [icePolicy, setIcePolicy] = useState(() => webRTCService.getIceTransportPolicy());

  useEffect(() => {
    const panel = panelRef.current;
    const board = panel?.parentElement;
    if (!panel || !board) return;

    const fit = () => {
      if (!board.clientWidth || !board.clientHeight) return;
      setPosition((current) => {
        const next = constrain(panel, current ?? {
          x: board.clientWidth - panel.offsetWidth - 16,
          y: board.clientHeight - panel.offsetHeight - 16,
        });
        return current?.x === next.x && current.y === next.y ? current : next;
      });
    };
    const observer = new ResizeObserver(fit);
    observer.observe(board);
    observer.observe(panel);
    fit();
    return () => observer.disconnect();
  }, []);

  const call = useSelector((state: { call: CallState }) => state.call);
  const canSimulateMediaFailure = call.status === "connected" &&
    call.mediaConnectionState === "connected" &&
    (call.iceConnectionState === "connected" || call.iceConnectionState === "completed") &&
    call.mediaRecoveryStatus === "idle";

  const isActive = [
    "initiating",
    "ringing",
    "connecting",
    "connected",
  ].includes(call.status);

  return (
    <div
      ref={panelRef}
      style={position ? { left: position.x, top: position.y } : { right: 0, bottom: 0 }}
      className={`absolute z-50 flex max-h-full max-w-full flex-col overflow-hidden
      rounded-xl border border-gray-600 bg-neutral-900 text-white shadow-xl ${expanded ? "w-72" : "w-max"}`}
    >
      <div className={`flex shrink-0 items-stretch ${expanded ? "border-b border-gray-700" : ""}`}>
        <button
          type="button"
          aria-label="Move Call Testing Panel with the arrow keys"
          className={`flex min-w-0 flex-1 touch-none select-none items-center gap-2 px-3 py-2 text-left text-sm font-semibold ${dragging ? "cursor-grabbing" : "cursor-grab"}`}
          onPointerDown={(event) => {
            const panel = panelRef.current;
            if (!panel || event.button !== 0 || drag.current) return;
            const rect = panel.getBoundingClientRect();
            event.currentTarget.setPointerCapture(event.pointerId);
            drag.current = {
              pointerId: event.pointerId,
              offset: { x: event.clientX - rect.left, y: event.clientY - rect.top },
            };
            setDragging(true);
          }}
          onPointerMove={(event) => {
            const panel = panelRef.current;
            const active = drag.current;
            const board = panel?.parentElement?.getBoundingClientRect();
            if (!panel || !board || active?.pointerId !== event.pointerId) return;
            setPosition(constrain(panel, {
              x: event.clientX - board.left - active.offset.x,
              y: event.clientY - board.top - active.offset.y,
            }));
          }}
          onLostPointerCapture={(event) => {
            if (drag.current?.pointerId !== event.pointerId) return;
            drag.current = null;
            setDragging(false);
          }}
          onKeyDown={(event) => {
            const panel = panelRef.current;
            const movement = arrowMovement[event.key];
            if (!panel || !movement) return;
            event.preventDefault();
            setPosition(constrain(panel, {
              x: panel.offsetLeft + movement.x,
              y: panel.offsetTop + movement.y,
            }));
          }}
        >
          <GripHorizontal size={18} aria-hidden />
          Call Testing Panel
        </button>
        <button
          type="button"
          aria-label={expanded ? "Minimize Call Testing Panel" : "Expand Call Testing Panel"}
          aria-expanded={expanded}
          aria-controls={controlsId}
          className="shrink-0 border-l border-gray-700 px-3 hover:bg-neutral-800 focus-visible:outline focus-visible:-outline-offset-2"
          onClick={() => setExpanded(!expanded)}
        >
          {expanded ? <ChevronDown size={18} aria-hidden /> : <ChevronUp size={18} aria-hidden />}
        </button>
      </div>
      <div id={controlsId} hidden={!expanded} className="min-h-0 overflow-y-auto p-4">
        {call.connectedAt && (
          <p className="text-sm">
            Established call duration:{" "}
            <CallDuration connectedAt={call.connectedAt} endedAt={call.endedAt} />
          </p>
        )}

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
          {isActive && call.iceConfigurationSource === "fallback" && (
            <p role="status">ICE configuration unavailable. Using STUN only.</p>
          )}
          <p>SDP signaling: {call.sdpSignalingState}</p>
          <p>Negotiation generation: {call.negotiationGeneration}</p>
          <p>Media recovery: {call.mediaRecoveryStatus}</p>
          <p>ICE restart attempts: {call.iceRestartAttempts}</p>
          {call.mediaRecoveryFailure && <p>Last media failure: {call.mediaRecoveryFailure}</p>}
          {call.recoveryAttempt > 0 && <p>Recovery attempts: {call.recoveryAttempt}</p>}
          {call.recoveryFailure && <p>Recovery failure: {call.recoveryFailure}</p>}
        </div>
        {process.env.NODE_ENV === "development" && (
          <label className="mt-2 flex items-center gap-2 text-xs">
            ICE transport
            <select
              className="rounded bg-neutral-800 p-1"
              disabled={isActive}
              value={icePolicy}
              onChange={(event) => {
                webRTCService.setTestIceTransportPolicy(event.target.value === "relay" ? "relay" : "all");
                setIcePolicy(webRTCService.getIceTransportPolicy());
              }}
            >
              <option value="all">Normal</option>
              <option value="relay">Force TURN</option>
            </select>
          </label>
        )}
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
          <>
            <button
              className="p-2 border rounded-full m-2 disabled:opacity-50"
              disabled={call.status !== "connected" || call.mediaRecoveryStatus !== "idle"}
              onClick={() => dispatch(simulateIceRestart())}
            >
              Trigger ICE Restart
            </button>
            <button
              className="p-2 border rounded-full m-2 disabled:opacity-50"
              disabled={!canSimulateMediaFailure}
              onClick={() => dispatch(simulateMediaFailure("terminal"))}
            >
              Simulate Terminal Media Failure
            </button>
            <button
              className="p-2 border rounded-full m-2 disabled:opacity-50"
              disabled={!canSimulateMediaFailure}
              onClick={() => dispatch(simulateMediaFailure("ice-exhausted"))}
            >
              Simulate ICE Recovery Exhaustion
            </button>
          </>
        )}
        {expanded && process.env.NODE_ENV === "development" && call.callId &&
          (call.status === "connecting" || call.status === "connected") && (
          <CallStats key={call.callId} />
        )}
      </div>
    </div>
  );
}
