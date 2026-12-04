import express from "express";
import { listContactReports, reviewContactReport } from "../controllers/Moderation";
import jwtVerifier from "../middlewares/jwt/jwtVerifier";
import { requireModerator } from "../middlewares/moderationAccess";

const router = express.Router();
router.use(jwtVerifier, requireModerator);
router.get("/contact-reports", listContactReports);
router.patch("/contact-reports/:id", reviewContactReport);
export default router;
