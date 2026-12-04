import { Middleware } from "@reduxjs/toolkit";
import { io, Socket } from "socket.io-client";
import { setConnectionStatus, sendText, markTextFailed, removeText, clearOutbox, type OutgoingMessage } from "./slices/SocketSlice";
import {
  ActiveContact,
  addActiveContact,
  addReceiverMessage,
  addSenderMessage,
  bulkAddContact,
  requestChatSync,
  updateChatPreference,
  updateChatTimer,
  pruneExpiredMessages,
  updateMessagePin,
  updateMessageReactions,
  starMsg,
  unstarMsg,
  updateChatUnread,
  Contact,
  deleteMsgR,
  markAllSeen,
  markSeen,
  markSemiSeen,
  markUserOffline,
  markUserOnline,
  MessageType,
} from "./slices/ChatSlice";
import toast from "react-hot-toast";
import {
  addQRparticipants,
  clearQRparticipants,
  DeviceMetadata,
  removeQRparticipants,
  setLoginStatus,
  setUser,
  setQRSession,
} from "./slices/UserSlice";
import { registerCallSocketHandlers } from "./registerCallSocketHandlers";
import {
  initiateCall,
  acceptCall,
  rejectCall,
  cancelCall,
  endCall,
  simulateIceRestart,
  simulateMediaFailure,
  isActiveCall,
} from "./callActions";
import { CallState, resetCall, setCall } from "./slices/CallSlice";
import { toggleMute } from "./callActions";
import { setMuted } from "./slices/CallSlice";
import { webRTCService } from "@/services/webrtc/WebRTCService";
import { getMediaErrorMessage } from "@/utils/getMediaErrorMessage";
import { createAcceptanceCredential } from "@/services/calling/CallRecoveryService";
import { iceConfigurationService } from "@/services/webrtc/IceConfigurationService";
import { historyDeleted, historySocketConnected, historyUpdated } from "./slices/CallHistorySlice";
import { isHistoryCallId, isHistoryItem } from "@/services/calling/callHistoryApi";

export let socket: Socket | null = null;
let callHandlers: ReturnType<typeof registerCallSocketHandlers> | undefined;
let socketUserId: string | null = null;

const disconnectSocket = () => {
  iceConfigurationService.setUser(null);
  callHandlers?.disposeCall();
  socket?.disconnect();
  socket = null;
  socketUserId = null;
  callHandlers = undefined;
};

export const socketMiddleware: Middleware =
  (store) => (next) => (action: any) => {
    if (setUser.match(action) && action.payload?._id && socketUserId &&
      action.payload._id !== socketUserId) {
      disconnectSocket();
      store.dispatch(clearOutbox());
    }
    if (action.type === "socket/connect") {
      const userId = action.payload;

      if (!userId) return next(action);
      if (socketUserId && socketUserId !== userId) {
        disconnectSocket();
        store.dispatch(clearOutbox());
      }
      iceConfigurationService.setUser(userId);
      if (!socket) {
        socketUserId = userId;
        socket = io(process.env.NEXT_PUBLIC_BACKEND_HOST, {
          withCredentials: true,
          autoConnect: true,
          reconnection: true,
          reconnectionAttempts: Infinity,
          reconnectionDelay: 1000,
          reconnectionDelayMax: 5000,
        });
        callHandlers = registerCallSocketHandlers(socket, store, userId);
        const boundSocket = socket;
        const recentIncoming = new Map<string, "counted" | "received" | "read">();
        const rememberIncoming = (id: string, status: "counted" | "received" | "read") => {
          recentIncoming.delete(id);
          recentIncoming.set(id, status);
          if (recentIncoming.size > 2048) {
            const oldest = recentIncoming.keys().next();
            if (!oldest.done) recentIncoming.delete(oldest.value);
          }
        };
        const receiveMessage = ({ messageData, senderDetail }: {
          messageData: MessageType;
          senderDetail: Parameters<typeof addReceiverMessage>[0]["sender"];
        }) => {
          if (socket !== boundSocket || messageData.receiver_id !== userId ||
            (messageData.expiresAt && Date.parse(messageData.expiresAt) <= Date.now())) return;
          const status = recentIncoming.get(messageData._id);
          const read = status === "read" || messageData.seen === "seen";
          rememberIncoming(messageData._id, read ? "read" : "received");
          store.dispatch(addReceiverMessage({
            data: read ? { ...messageData, seen: "seen" } : messageData,
            sender: senderDetail,
            alreadyCounted: status !== undefined,
            alreadyReceived: status === "received" || status === "read",
          }));
        };
        let connectedBefore = false;
        const isHistoryBinding = () => socket === boundSocket && socketUserId === userId;
        socket.on("call:history-updated", (item: unknown) => {
          if (isHistoryBinding() && isHistoryItem(item)) store.dispatch(historyUpdated(item));
        });
        socket.on("call:history-deleted", (event?: { callId?: unknown }) => {
          if (isHistoryBinding() && isHistoryCallId(event?.callId)) store.dispatch(historyDeleted(event.callId));
        });
        socket.on("connect", () => {
          store.dispatch(setConnectionStatus(true));
          if (connectedBefore) store.dispatch(requestChatSync(undefined));
          if (isHistoryBinding()) store.dispatch(historySocketConnected(connectedBefore));
          connectedBefore = true;
        });
        socket.on("newMessage", receiveMessage);
        socket.on("sentMessageSynced", (data: { messageData: MessageType; recipient?: Parameters<typeof addSenderMessage>[0]["recipient"] }) => {
          store.dispatch(addSenderMessage({ data: data.messageData, recipient: data.recipient }));
        });
        socket.on("newAttachment", receiveMessage);
        socket.on("allSeen", ({ allSeenBy, messageIds }: { allSeenBy: string; messageIds?: string[] }) => {
          if (!allSeenBy) return;
          store.dispatch(markAllSeen({ contactId: allSeenBy, messageIds }));
        });
        socket.on("seenDone", (data) => {
          const { msg_id, receiver_id } = data;
          store.dispatch(markSeen({ msg_id, receiver_id }));
        });
        socket.on("chatUnreadUpdated", (data: {
          contactId: string;
          unread: number;
          unreadMessageIds?: string[];
          readMessageIds?: string[];
        }) => {
          if (socket !== boundSocket) return;
          // The count already includes unread messages whose delivery event may still be in flight.
          for (const id of data.unreadMessageIds ?? []) {
            if (!recentIncoming.has(id)) rememberIncoming(id, "counted");
          }
          for (const id of data.readMessageIds ?? []) rememberIncoming(id, "read");
          store.dispatch(updateChatUnread(data));
        });
        socket.on("messageStarUpdated", ({ id, starred }: { id: string; starred: boolean }) => {
          store.dispatch(starred ? starMsg({ id }) : unstarMsg({ id }));
        });
        socket.on("messageReactionsUpdated", (payload: Parameters<typeof updateMessageReactions>[0]) => {
          if (socket === boundSocket) store.dispatch(updateMessageReactions(payload));
        });
        socket.on("messagePinUpdated", (payload: Parameters<typeof updateMessagePin>[0]) => {
          if (socket === boundSocket) store.dispatch(updateMessagePin(payload));
        });
        socket.on("chatPreferenceUpdated", (preference: Parameters<typeof updateChatPreference>[0]) => {
          store.dispatch(updateChatPreference(preference));
        });
        socket.on("chatChanged", ({ contactId }: { contactId?: string }) => {
          store.dispatch(requestChatSync(contactId));
        });
        socket.on("chatTimerUpdated", (data: Parameters<typeof updateChatTimer>[0]) => {
          if (socket === boundSocket) store.dispatch(updateChatTimer(data));
        });
        socket.on("messageExpired", ({ id, contactId }: { id: string; contactId: string }) => {
          if (socket !== boundSocket) return;
          store.dispatch(pruneExpiredMessages({ id, now: Date.now() }));
          store.dispatch(requestChatSync(contactId));
        });
        socket.on("semiSeenDone", (data) => {
          const { messageIds, receiver_id } = data;
          store.dispatch(markSemiSeen({ messageIds, receiver_id }));
        });
        socket.on("deleteMsgs", (data) => {
          const { ids, deletedBy } = data as {
            ids: string[];
            deletedBy: string;
          };
          store.dispatch(deleteMsgR({ ids, deletedBy }));
        });
        socket.on("newConversation", (data) => {
          const { user } = data as {
            user: ActiveContact;
          };
          store.dispatch(
            addActiveContact({
              _id: user._id,
              name: user.name,
              pic: user?.pic || "",
              lastSeen: user.lastSeen,
              lastMessage: {
                _id: `start chatting - ${user._id}`,
                sender_id: "start chatting",
                receiver_id: "start chatting",
                content: "start chatting...",
                seen: "unseen",
                starred: false,
                attachments: [],
                deletedFor: true,
                createdAt: "invalid" as unknown as Date,
              },
              unread: 0,
              fullPhone: user.fullPhone,
            }),
          );
        });
        socket.on("QRparticipants", (data) => {
          const { deviceActive } = data as { deviceActive: DeviceMetadata };
          if (deviceActive) {
            store.dispatch(addQRparticipants(deviceActive));
          }
        });
        socket.on("removeQRparticipants", (data) => {
          const { thumbmark } = data as { thumbmark: string };
          if (thumbmark) {
            store.dispatch(removeQRparticipants(thumbmark));
          }
        });
        socket.on(
          "addSyncContact",
          (data: { contact: Contact[]; closeSession: boolean }) => {
            if (data.contact && data.contact.length > 0) {
              store.dispatch(bulkAddContact(data.contact));
              toast.success("Contact Imported Successfully");
            }
            if (data.closeSession) {
              store.dispatch(setQRSession(null));
              store.dispatch(clearQRparticipants());
            }
          },
        );
        socket.on("getOfflineUser", (data) => {
          const { userId, lastSeen } = data;
          if (userId && lastSeen) {
            store.dispatch(markUserOffline({ userId, lastSeen }));
          }
        });
        socket.on("joinedUser", (data) => {
          const userId = typeof data === "string" ? data : data?.userId;
          if (userId) {
            store.dispatch(markUserOnline(userId));
          }
        });
        socket.on("connect_error", (error) => {
          console.error("Socket connection error:", error.message);
          if (!socket?.active) callHandlers?.disposeCall();
          if (error.message === "Unauthorized") {
            store.dispatch(setConnectionStatus(false));
            store.dispatch(setLoginStatus("unauthenticated"));
          }
        });
        socket.on("disconnect", (reason) => {
          console.log("Socket disconnected:", reason);
          store.dispatch(setConnectionStatus(false));
        });
      }
      if (!socket.connected) {
        socket.connect();
      }
    }

    //Request via socket
    if (sendText.match(action)) {
      const item = action.payload;
      const outbox = () => (store.getState() as { socket: { outbox: Record<string, OutgoingMessage> } }).socket.outbox;
      const previous = outbox()[item.id];
      if (previous?.status === "sending") return;
      if (previous && (previous.receiverId !== item.receiverId || previous.content !== item.content || previous.replyToId !== item.replyToId)) return;
      const result = next(action);
      const connection = socket;
      if (!connection?.connected) {
        store.dispatch(markTextFailed(item.id));
        return result;
      }
      connection.volatile.timeout(8000).emit("sendMessage", {
        receiver_id: item.receiverId, content: item.content, clientMessageId: item.id, replyToId: item.replyToId,
      }, (error: Error | null, ack?: { sendMessage?: { success: boolean; messageData?: MessageType } }) => {
        if (socket !== connection || !outbox()[item.id]) return;
        if (error || !ack?.sendMessage?.success || !ack.sendMessage.messageData) {
          store.dispatch(markTextFailed(item.id));
          return;
        }
        store.dispatch(addSenderMessage({ data: ack.sendMessage.messageData, localSend: true }));
        store.dispatch(removeText(item.id));
      });
      return result;
    }
    if (action.type === "socket/sendSocketRequest") {
      if (!socket?.connected) {
        console.log("Socket is not connected");
        return;
      }
      const { event, data } = action.payload;
      type SocketResponse = {
        sendMessage?: {
          success: boolean;
          message?: string;
          messageData?: MessageType;
          receiverDetail: {
            _id: string;
            name: string;
            pic: string;
            lastSeen: Date;
            fullPhone: string;
          };
        };
      };
      socket.emit(event, data, (response: SocketResponse) => {
        switch (event) {
          case "sendMessage": {
            const eventResponse = response.sendMessage;
            if (!eventResponse) return;
            if (eventResponse.success) {
              store.dispatch(
                addSenderMessage({
                  data: eventResponse.messageData!,
                  localSend: true,
                }),
              );
            } else {
              toast.error(eventResponse.message!);
            }
            break;
          }
          default:
            break;
        }
      });
      return;
    }

    if (action.type === "socket/disconnect" ||
      (setLoginStatus.match(action) && action.payload === "unauthenticated")) {
      disconnectSocket();
      store.dispatch(clearOutbox());
    }

    if (simulateIceRestart.match(action)) {
      callHandlers?.simulateIceRestart();
      return next(action);
    }
    if (simulateMediaFailure.match(action)) {
      callHandlers?.simulateMediaFailure(action.payload);
      return next(action);
    }

    if (endCall.match(action)) {
      callHandlers?.endCall();
      return next(action);
    }
    if (cancelCall.match(action)) {
      callHandlers?.cancelOutgoing();
      return next(action);
    }
    if (rejectCall.match(action)) {
      callHandlers?.rejectIncoming();
      return next(action);
    }

    //call actions
    const isCallAction =
      initiateCall.match(action) ||
      acceptCall.match(action);
    if (isCallAction) {
      if (!socket?.connected) {
        toast.error("Socket is not connected");
        return next(action);
      }

      const { call } = store.getState() as {
        call: CallState;
      };
      if (call.signalingStatus === "reconnecting") {
        toast.error("Call signaling is reconnecting");
        return next(action);
      }

      // Initiate outgoing call

      if (initiateCall.match(action)) {
        const { receiverId, type } = action.payload;

        if (isActiveCall(call.status) || call.isRequestingMedia) {
          return next(action);
        }

        const currentSocket = socket;
        const currentHandlers = callHandlers;
        const attemptId = crypto.randomUUID();
        const isCurrentAttempt = () => {
          const { call: latestCall } = store.getState() as { call: CallState };
          return socket === currentSocket && latestCall.status === "initiating" &&
            latestCall.initiationAttemptId === attemptId;
        };

        store.dispatch(resetCall());

        store.dispatch(
          setCall({
            receiverId,
            initiationAttemptId: attemptId,
            type,
            direction: "outgoing",
            status: "initiating",
            isRequestingMedia: true,
            createdAt: new Date().toISOString(),
          }),
        );

        void (async () => {
          try {
            await webRTCService.initializeLocalStream();

            if (!isCurrentAttempt() || !currentSocket.connected) return;

            store.dispatch(
              setCall({
                isRequestingMedia: false,
              }),
            );

            currentHandlers?.sendInitiation(attemptId, receiverId, type);
          } catch (error) {
            if (!isCurrentAttempt()) return;

            const message = getMediaErrorMessage(error);
            currentHandlers?.failInitiation(attemptId, message);
            toast.error(message);
          }
        })();

        return next(action);
      }

      const { callId, status, direction } = call;

      if (!callId) return next(action);

      // Accept incoming call

      if (
        acceptCall.match(action) &&
        status === "ringing" &&
        direction === "incoming"
      ) {
        if (call.isRequestingMedia) {
          return next(action);
        }

        const currentSocket = socket;
        const socketId = socket.id;
        const isCurrentAcceptance = () => {
          const { call: latestCall } = store.getState() as { call: CallState };
          return socket === currentSocket && currentSocket.connected && currentSocket.id === socketId &&
            latestCall.callId === callId && latestCall.status === "ringing" && latestCall.isRequestingMedia;
        };

        store.dispatch(
          setCall({
            isRequestingMedia: true,
            error: null,
          }),
        );

        void (async () => {
          try {
            await webRTCService.initializeLocalStream();
            if (!isCurrentAcceptance()) return;
            const { token, recoveryTokenHash } = await createAcceptanceCredential();
            if (!isCurrentAcceptance()) return;
            callHandlers?.sendAcceptance(callId, token, recoveryTokenHash);
          } catch (error) {
            if (!isCurrentAcceptance()) return;

            const message = getMediaErrorMessage(error);

            webRTCService.cleanup();

            store.dispatch(
              setCall({
                isRequestingMedia: false,
                error: message,
              }),
            );

            toast.error(message);
          }
        })();

        return next(action);
      }

      return next(action);
    }
    //mute toggle action
    if (toggleMute.match(action)) {
      const { call } = store.getState() as {
        call: CallState;
      };

      if (!["connecting", "connected"].includes(call.status)) {
        return next(action);
      }

      const isMuted = !call.isMuted;

      const success = webRTCService.setMuted(isMuted);

      if (success) {
        store.dispatch(setMuted(isMuted));
      }

      return next(action);
    }
    return next(action);
  };
