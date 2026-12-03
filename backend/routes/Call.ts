import express, { type Response } from "express";
import { turnConfig } from "../envConfig";
import { verifyAccessCookie } from "../middlewares/jwt/jwtVerifier";
import { createCallRateLimiter } from "../socket/services/callRateLimiter";
import type { AuthRequest } from "../types/AuthRequest";
import { generateTurnCredentials } from "../utils/turnCredentials";
import { deleteCallHistory, getCallHistory, listCallHistory } from "../controllers/CallHistory";

const router = express.Router();
const checkCallRate = createCallRateLimiter();
const stunServer = { urls: ["stun:stun.l.google.com:19302"] };

router.get(
  "/ice-servers",
  (_req, res, next) => {
    res.set("Cache-Control", "no-store");
    next();
  },
  verifyAccessCookie,
  (req: AuthRequest, res: Response) => {
    const userId = req.user?._id;
    if (typeof userId !== "string" || !userId) {
      return res.status(401).json({ message: "Unauthorized", issue: "not verified" });
    }
    if (!checkCallRate(userId, "iceServers")) {
      return res.status(429).json({ success: false, message: "Too many ICE server requests" });
    }
    if (turnConfig.status === "disabled") {
      return res.json({ success: true, iceServers: [stunServer], expiresAt: null });
    }
    if (turnConfig.status !== "enabled") {
      return res.status(503).json({ success: false, message: "TURN configuration is invalid" });
    }

    const { host, port, tlsPort, sharedSecret, ttlSeconds } = turnConfig;
    const { username, credential, expiresAt } = generateTurnCredentials(
      userId,
      sharedSecret,
      ttlSeconds,
    );
    const turnServer = {
      urls: [
        `turn:${host}:${port}?transport=udp`,
        `turn:${host}:${port}?transport=tcp`,
        `turns:${host}:${tlsPort}?transport=tcp`,
      ],
      username,
      credential,
    };
    return res.json({ success: true, iceServers: [stunServer, turnServer], expiresAt });
  },
);

router.use("/history", (_req, res, next) => {
  res.set("Cache-Control", "no-store");
  next();
}, verifyAccessCookie);
router.get("/history", listCallHistory);
router.route("/history/:callId").get(getCallHistory).delete(deleteCallHistory);

export default router;
