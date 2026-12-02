"use client";

import { useEffect, useState } from "react";
import { getAudioCallStats } from "@/services/webrtc/getAudioCallStats";
import { webRTCService } from "@/services/webrtc/WebRTCService";

const format = (value?: number, unit = "") =>
  value === undefined ? "—" : value.toLocaleString(undefined, { maximumFractionDigits: 1 }) + unit;

export default function CallStats() {
  const [open, setOpen] = useState(false);
  const [stats, setStats] = useState<Awaited<ReturnType<typeof getAudioCallStats>>>();

  useEffect(() => {
    if (!open) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      const peer = webRTCService.getPeerConnection();
      if (peer) {
        try {
          const snapshot = await getAudioCallStats(peer);
          if (!stopped && webRTCService.getPeerConnection() === peer) setStats(snapshot);
        } catch {
          if (!stopped) setStats(undefined);
        }
      } else if (!stopped) {
        setStats(undefined);
      }
      if (!stopped) timer = setTimeout(() => void poll(), 2000);
    };
    void poll();
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [open]);

  return (
    <details className="mt-2 text-xs" onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary>WebRTC diagnostics</summary>
      <p>Connection / ICE state: {stats?.connectionState ?? "-"} / {stats?.iceConnectionState ?? "-"}</p>
      <p>Selected pair: {stats?.pairId ?? "-"}</p>
      <p>ICE pair: {stats?.localType ?? "—"} → {stats?.remoteType ?? "—"}</p>
      <p>ICE protocol: {stats?.protocol ?? "—"}</p>
      <p>Round trip: {format(stats?.roundTripMs, " ms")}</p>
      <p>TURN relay protocol: {stats?.relayProtocol ?? "-"}</p>
      <p>Pair bytes sent / received: {format(stats?.pairSentBytes)} / {format(stats?.pairReceivedBytes)}</p>
      <p>RTP packets sent / received: {format(stats?.sentPackets)} / {format(stats?.receivedPackets)}</p>
      <p>Inbound packet loss / jitter: {format(stats?.lostPackets)} / {format(stats?.jitterMs, " ms")}</p>
      <p>RTP bytes sent / received: {format(stats?.sentBytes)} / {format(stats?.receivedBytes)}</p>
    </details>
  );
}
