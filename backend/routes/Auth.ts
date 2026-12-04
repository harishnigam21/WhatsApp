import express from "express";
import { limitOtp } from "../middlewares/otpRateLimit";
import {
  handleLogout,
  handleRefresh,
  Login,
  sendOTPCon,
  verifyOTPCon,
} from "../controllers/Auth";
const router = express.Router();
router.route("/send-otp").post(limitOtp("send"), sendOTPCon);
router.route("/login").post(Login);
router.route("/verify-otp").post(limitOtp("verify"), verifyOTPCon);
router.route("/refresh").get(handleRefresh);
router.route("/logout").post(handleLogout);
export default router;
