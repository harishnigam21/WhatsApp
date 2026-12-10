"use client";

import { Volume2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { webRTCService } from "@/services/webrtc/WebRTCService";

export default function CallAudioOutput() {
  const [supported, setSupported] = useState(false);
  const [hasPicker, setHasPicker] = useState(false);
  const [outputs, setOutputs] = useState<MediaDeviceInfo[]>([]);
  const [selected, setSelected] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const pending = useRef(false);
  const active = useRef(false);

  useEffect(() => {
    active.current = true;
    const devices = navigator.mediaDevices;
    const canSwitch = typeof HTMLMediaElement !== "undefined" &&
      typeof HTMLMediaElement.prototype.setSinkId === "function";
    setSupported(canSwitch);
    setHasPicker(typeof (devices as (MediaDevices & { selectAudioOutput?: unknown }) | undefined)?.selectAudioOutput === "function");
    const refresh = () => {
      void devices?.enumerateDevices().then((list) => {
        if (active.current) setOutputs(list.filter(({ kind, deviceId }) => kind === "audiooutput" && !!deviceId && deviceId !== "default"));
      }).catch(() => {});
    };
    if (canSwitch) {
      setSelected(webRTCService.getAudioOutputId());
      refresh();
      devices?.addEventListener("devicechange", refresh);
    }
    return () => {
      active.current = false;
      devices?.removeEventListener("devicechange", refresh);
    };
  }, []);

  const switchOutput = async (deviceId?: string) => {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    setError("");
    try {
      const device = await webRTCService.setAudioOutput(deviceId);
      if (!active.current) return;
      if (device) setOutputs((list) => [...list.filter(({ deviceId }) => deviceId !== device.deviceId), device]);
      setSelected(webRTCService.getAudioOutputId());
    } catch (failure) {
      if (!active.current) return;
      if (deviceId === undefined && failure instanceof DOMException && failure.name === "NotAllowedError") {
        setError("No audio output was selected.");
      } else {
        setError("Could not switch audio output. Try another device or use your system audio controls.");
      }
    } finally {
      pending.current = false;
      if (active.current) setBusy(false);
    }
  };

  return (
    <details className="mt-3 border-t border-borderhl/40 pt-2 text-sm">
      <summary className="flex min-h-9 cursor-pointer items-center gap-2 text-txpri">
        <Volume2 size={17} aria-hidden /> Audio output
      </summary>
      <div className="space-y-2 pb-1 pt-1">
        {supported && (outputs.length > 0 || hasPicker || !!selected) ? (
          <>
            <select aria-label="Call audio output" disabled={busy} value={selected}
              onChange={(event) => void switchOutput(event.target.value)}
              className="w-full rounded-lg border border-borderhl bg-bgtri px-2 py-2 text-txpri">
              <option value="">System default</option>
              {selected && !outputs.some(({ deviceId }) => deviceId === selected) &&
                <option value={selected} disabled>Selected device</option>}
              {outputs.map(({ deviceId, label }, index) =>
                <option key={deviceId} value={deviceId}>{label || `Audio device ${index + 1}`}</option>)}
            </select>
            {hasPicker && <button type="button" disabled={busy} onClick={() => void switchOutput()}
              className="min-h-10 rounded-lg px-2 text-pri hover:bg-borderhl/30">Choose another device</button>}
          </>
        ) : <p className="text-txsec">Audio output switching is unavailable in this browser. The call uses your device’s current audio output.</p>}
        {error && <p role="status" className="text-danger">{error}</p>}
      </div>
    </details>
  );
}
