import express from "express";
import {
  deleteMsg,
  sendMsg,
  setMessageStars,
  startMsg,
  unStartMsg,
} from "../controllers/Message";
import jwtVerifier from "../middlewares/jwt/jwtVerifier";
import { cancelUpload } from "../controllers/AttachmentUploads";
import { forwardMessages } from "../controllers/ForwardMessages";
import { reportMessage, setMessagePin, setMessageReaction } from "../controllers/MessageActions";
const router = express.Router();
router.delete("/uploads/:id", jwtVerifier, cancelUpload);
router.patch("/stars", jwtVerifier, setMessageStars);
router.route("/:id").delete(jwtVerifier, deleteMsg);
router.route("/send").post(jwtVerifier, sendMsg);
router.route("/forward").post(jwtVerifier, forwardMessages);
router.route("/:id/reaction").patch(jwtVerifier, setMessageReaction);
router.route("/:id/pin").patch(jwtVerifier, setMessagePin);
router.route("/:id/report").post(jwtVerifier, reportMessage);
router.route("/unstar/:id").get(jwtVerifier, unStartMsg);
router.route("/star/:id").get(jwtVerifier, startMsg);
export default router;
