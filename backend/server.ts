import express from "express";
import http, { type IncomingMessage, type ServerResponse } from "http";
import cors from "cors";
import connectDB, { dependenciesReady } from "./DB/DBConnection";
import Auth from "./routes/Auth";
import Message from "./routes/Message";
import Users from "./routes/Users";
import Chat from "./routes/Chat";
import Contact from "./routes/Contact";
import Call from "./routes/Call";
import Moderation from "./routes/Moderation";
import corsOptions from "./config/cors";
import { envList } from "./envConfig";
import { Server } from "socket.io";
import credentials from "./middlewares/credentials/credentials";
import cookieParser from "cookie-parser";
import User from "./models/User";
import { registerFileUploadHandlers } from "./socket/handlers/fileUpload";
import { cleanAttachmentUploads } from "./socket/services/attachmentUploads";
import { expireMessages } from "./socket/services/expireMessages";
import { sendMessage } from "./socket/handlers/sendMessage";
import { seenAll } from "./socket/handlers/seenAll";
import { markSeen } from "./socket/handlers/markSeen";
import { onOnlineChangeStatus } from "./socket/services/onOnlineChangeStatus";
import { socketLogs } from "./socket/services/socketLogs";
import { verifyUser } from "./socket/services/verifyUser";
import { userSocketIds } from "./socket/services/userSocketIds";
import { isChatBlocked } from "./socket/services/chatBlocking";
import { registerCallHistoryNotifications } from "./socket/services/callHistoryNotifications";
import { createSocketPolicy } from "./socket/services/socketPolicy";
import { notifyChatPresence } from "./socket/services/chatPresence";
import {
  handleCallSocketDisconnect,
  registerCallHandlers,
} from "./socket/handlers/call";
connectDB();
const app = express();
app.use(cookieParser());
const server = http.createServer(app);
const PORT = envList.PORT || 5004;

//socket setup
const socketPolicy = createSocketPolicy(process.env);
export const io = new Server(server, {
  cors: { origin: socketPolicy.origins, credentials: true },
  pingInterval: 25000,
  pingTimeout: 120000,
  maxHttpBufferSize: socketPolicy.maxHttpBufferSize,
});
// Engine.IO middleware runs on polling requests and direct or upgraded WebSockets.
io.engine.use((request: IncomingMessage, _response: ServerResponse, next: (error?: Error) => void) => {
  if (socketPolicy.permits(request)) next();
  else next(new Error("Origin not allowed"));
});
export { userSocketIds };
registerCallHistoryNotifications(io);
const pendingOfflineUpdates = new Map<string, Date>();

//verify user
verifyUser(io);

//socket logs
socketLogs(io);

//socket connection handler
io.on("connection", (socket) => {
  const userId = socket.data.userId as string;
  if (!userId) return;
  const firstDevice = !userSocketIds.has(userId);
  console.log("User Connected", userId);
  if (!userSocketIds.has(userId)) {
    userSocketIds.set(userId, new Set());
  }
  userSocketIds.get(userId)!.add(socket.id);
  pendingOfflineUpdates.delete(userId);
  //sendMessage
  sendMessage(io, socket, isChatBlocked);
  // mark seen all``
  seenAll(io, socket);
  // mark seen for one message
  markSeen(io, socket);
  //file upload
  registerFileUploadHandlers(io, socket);
  //call feature
  registerCallHandlers(io, socket, undefined, isChatBlocked);
  //on disconnect
  socket.on("disconnect", async (reason) => {
    const newDate = new Date();
    const userSockets = userSocketIds.get(userId);
    if (!userSockets?.delete(socket.id)) return;

    const isOffline = userSockets.size === 0;
    if (isOffline) {
      userSocketIds.delete(userId);
      pendingOfflineUpdates.set(userId, newDate);
    }

    try {
      handleCallSocketDisconnect(io, socket);
    } catch (error) {
      console.error("Call disconnect handling failed:", error);
    }
    if (isOffline) {
      try {
        await User.findByIdAndUpdate(userId, {
          $max: { lastSeen: newDate },
        });
      } catch (error) {
        console.error("Failed to persist last seen:", error);
      } finally {
        // A reconnect or a newer disconnect supersedes this update.
        if (pendingOfflineUpdates.get(userId) === newDate) {
          pendingOfflineUpdates.delete(userId);
          if (!userSocketIds.has(userId)) {
            void notifyChatPresence(io, userId, false, newDate);
          }
        }
      }
    }

    console.log("User Disconnected", {
      userId,
      socketId: socket.id,
      reason,
      time: newDate.toISOString(),
    });
  });

  if (firstDevice) void notifyChatPresence(io, userId, true);
  void onOnlineChangeStatus(userId, io).catch((error: unknown) => {
    console.error("Message reconciliation failed:", error);
  });
});

//middleware's
app.use(credentials);
app.use(cors(corsOptions));
app.get("/ready", (_req, res) => {
  const ready = dependenciesReady();
  res.set("Cache-Control", "no-store").status(ready ? 200 : 503).json({ ready });
});
app.use("/api", (_req, res, next) => {
  if (!dependenciesReady()) return res.status(503).json({ message: "Service temporarily unavailable" });
  next();
});
//currently not using this, switched to multer
// app.use(express.json({ limit: "50mb" }));
app.use(express.json());
// app.use(express.urlencoded({ limit: "50mb", extended: true }));
//routes
app.use("/api/auth", Auth);
app.use("/api/message", Message);
app.use("/api/users", Users);
app.use("/api/chat", Chat);
app.use("/api/contacts", Contact);
app.use("/api/call", Call);
app.use("/api/moderation", Moderation);

app.get("/", (req, res) =>
  res.status(200).json({ message: "Backend Server running successfully" }),
);
server.listen(PORT, () =>
  console.log(`Backend Server is running at PORT No.-->> ${PORT}`),
);
setInterval(() => {
  if (dependenciesReady()) void cleanAttachmentUploads().catch(() => console.error("Attachment cleanup failed"));
}, 15_000).unref();
let expiringMessages = false;
setInterval(async () => {
  if (!dependenciesReady() || expiringMessages) return;
  expiringMessages = true;
  try {
    await expireMessages(io);
  } catch {
    console.error("Disappearing message cleanup failed");
  } finally {
    expiringMessages = false;
  }
}, 15_000).unref();
export default server;
