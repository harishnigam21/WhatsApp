import { createHmac } from "node:crypto";

export const generateTurnCredentials = (
  userId: string,
  sharedSecret: string,
  ttlSeconds: number,
  nowMs = Date.now(),
) => {
  const expiresAt = Math.floor(nowMs / 1000) + ttlSeconds;
  const username = `${expiresAt}:${userId}`;
  const credential = createHmac("sha1", sharedSecret)
    .update(username)
    .digest("base64");
  return { expiresAt, username, credential };
};
