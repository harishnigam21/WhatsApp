"use client";

import { useEffect, useState } from "react";

interface Props {
  connectedAt: string | null;
  endedAt?: string | null;
}

const calculateDuration = (
  connectedAt: string | null,
  endedAt?: string | null,
): number => {
  if (!connectedAt) return 0;

  const start = new Date(connectedAt).getTime();

  const end = endedAt ? new Date(endedAt).getTime() : Date.now();

  return Math.max(0, Math.floor((end - start) / 1000));
};

const formatDuration = (seconds: number): string => {
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const remainingSeconds = seconds % 60;

  const pad = (value: number) => String(value).padStart(2, "0");

  return hours > 0
    ? `${pad(hours)}:${pad(minutes)}:${pad(remainingSeconds)}`
    : `${pad(minutes)}:${pad(remainingSeconds)}`;
};

export default function CallDuration({ connectedAt, endedAt }: Props) {
  const [duration, setDuration] = useState(() =>
    calculateDuration(connectedAt, endedAt),
  );

  useEffect(() => {
    const updateDuration = () => {
      setDuration(calculateDuration(connectedAt, endedAt));
    };

    updateDuration();

    if (!connectedAt || endedAt) return;

    const interval = setInterval(updateDuration, 1000);

    return () => clearInterval(interval);
  }, [connectedAt, endedAt]);

  return <span className="tabular-nums">{formatDuration(duration)}</span>;
}
