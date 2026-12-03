import { createHash } from "node:crypto";
import type { RequestHandler } from "express";
import redis from "../config/redis_connect";

const increment = `
local count = redis.call('INCR', KEYS[1])
if count == 1 then redis.call('EXPIRE', KEYS[1], ARGV[1]) end
return count
`;

export const limitOtp = (operation: "send" | "verify"): RequestHandler => async (req, res, next) => {
  const phone = [req.body?.phoneCode, req.body?.phone].map((part) =>
    typeof part === "string" ? part.replace(/\D/g, "").slice(0, 18) : "").join("");
  const identity = (value: string) => createHash("sha256").update(value).digest("hex");
  const window = operation === "send" ? 60 : 300;
  try {
    const ipCount = Number(await redis.eval(increment, 1, `otp:${operation}:ip:${identity(req.ip ?? "")}`, window));
    const phoneCount = phone ? Number(await redis.eval(increment, 1, `otp:${operation}:phone:${identity(phone)}`, window)) : 0;
    if (ipCount > 20 || phoneCount > (operation === "send" ? 1 : 5)) {
      res.set("Retry-After", String(window)).status(429).json({ message: "Please wait before trying again." });
      return;
    }
    next();
  } catch {
    res.status(503).json({ message: "Verification temporarily unavailable" });
  }
};
