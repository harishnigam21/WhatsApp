export const callRateLimits = {
  initiate: { limit: 12, windowMs: 30_000 },
  accept: { limit: 16, windowMs: 20_000 },
  recover: { limit: 24, windowMs: 25_000 },
  restart: { limit: 10, windowMs: 10_000 },
  replay: { limit: 8, windowMs: 10_000 },
  sdp: { limit: 24, windowMs: 10_000 },
  ice: { limit: 400, windowMs: 5_000 },
  iceServers: { limit: 10, windowMs: 60_000 },
  mediaReport: { limit: 12, windowMs: 30_000 },
  history: { limit: 60, windowMs: 60_000 },
} as const;

export type CallRateCategory = keyof typeof callRateLimits;
export type CheckCallRate = (userId: string, category: CallRateCategory) => boolean;

export const createCallRateLimiter = (
  now = () => performance.now(),
  maxEntries = 20_000,
): CheckCallRate => {
  const buckets = new Map<string, { count: number; expiresAt: number }>();
  let nextSweep = 0;
  return (userId, category) => {
    const time = now();
    if (time >= nextSweep) {
      for (const [key, bucket] of buckets) {
        if (time >= bucket.expiresAt) buckets.delete(key);
      }
      nextSweep = time + 1_000;
    }
    const key = category + ":" + userId;
    const bucket = buckets.get(key);
    const { limit, windowMs } = callRateLimits[category];
    if (bucket && time < bucket.expiresAt) {
      if (bucket.count >= limit) return false;
      bucket.count++;
      return true;
    }
    if (!bucket && buckets.size >= maxEntries) return false;
    buckets.set(key, { count: 1, expiresAt: time + windowMs });
    return true;
  };
};

export const checkCallRate = createCallRateLimiter();
