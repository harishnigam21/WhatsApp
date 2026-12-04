import { useEffect, useState } from "react";
import { lastSeen } from "@/utils/dateFormats";

export default function ChatPresence({ online, timestamp }: { online: boolean; timestamp: Date | string }) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (online || !timestamp) return;
    const seenAt = new Date(timestamp).getTime();
    if (!Number.isFinite(seenAt)) return;
    let timer: number;
    const tick = () => {
      window.clearTimeout(timer);
      const current = Date.now();
      setNow(current);
      const age = Math.max(0, current - seenAt);
      const unit = age < 60_000 ? 1000 : 60_000;
      timer = window.setTimeout(tick, unit - age % unit);
    };
    tick();
    document.addEventListener("visibilitychange", tick);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", tick);
    };
  }, [online, timestamp]);
  const relative = timestamp && !online ? lastSeen(timestamp, now) : "";
  return online ? <span>Online</span> : relative ? <span>last seen {relative}</span> : null;
}
