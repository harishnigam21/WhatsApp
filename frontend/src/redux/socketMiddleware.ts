import { Middleware } from "@reduxjs/toolkit";
import { io, Socket } from "socket.io-client";
import { setConnectionStatus } from "./slices/SocketSlice";
import {
  ActiveContact,
  addActiveContact,
  addReceiverMessage,
  addSenderMessage,
  bulkAddContact,
  clearUnread,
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
} from "./callActions";
import { CallState, resetCall, setCall } from "./slices/CallSlice";
import { toggleMute } from "./callActions";
import { setMuted } from "./slices/CallSlice";
import { webRTCService } from "@/services/webrtc/WebRTCService";
import { getMediaErrorMessage } from "@/utils/getMediaErrorMessage";

export let socket: Socket | null = null;
let callHandlers: ReturnType<typeof registerCallSocketHandlers> | undefined;

export const socketMiddleware: Middleware =
  (store) => (next) => (action: any) => {
    if (action.type === "socket/connect") {
      const userId = action.payload;

      if (!userId) return next(action);
      if (!socket) {
        socket = io(process.env.NEXT_PUBLIC_BACKEND_HOST, {
          withCredentials: true,
          autoConnect: true,
          reconnection: true,
          reconnectionAttempts: Infinity,
          reconnectionDelay: 1000,
          reconnectionDelayMax: 5000,
        });
        callHandlers = registerCallSocketHandlers(socket, store, userId);
        socket.on("connect", () => {
          store.dispatch(setConnectionStatus(true));
        });
        socket.on(
          "newMessage",
          (data: {
            messageData: MessageType;
            senderDetail: {
              _id: string;
              name: string;
              pic: string;
              lastSeen: Date;
              fullPhone: string;
            };
          }) => {
            store.dispatch(
              addReceiverMessage({
                data: data.messageData!,
              }),
            );
          },
        );
        socket.on(
          "newAttachment",
          (data: {
            messageData: MessageType;
            senderDetail: {
              _id: string;
              name: string;
              pic: string;
              lastSeen: Date;
              fullPhone: string;
            };
          }) => {
            store.dispatch(
              addReceiverMessage({
                data: data.messageData!,
              }),
            );
          },
        );
        socket.on("allSeen", (data) => {
          const { allSeenBy } = data;
          if (!allSeenBy) return;
          store.dispatch(markAllSeen(allSeenBy));
        });
        socket.on("seenDone", (data) => {
          const { msg_id, receiver_id, lastSeen } = data;
          store.dispatch(markSeen({ msg_id, receiver_id, lastSeen }));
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
          const { userId } = data;
          if (userId) {
            store.dispatch(markUserOnline(userId));
          }
        });
        socket.on("connect_error", (error) => {
          console.error("Socket connection error:", error.message);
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
        seenAll?: {
          success: boolean;
          allSeenOf?: string;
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
                }),
              );
            } else {
              toast.error(eventResponse.message!);
            }
            break;
          }
          case "seenAll": {
            const eventResponse = response.seenAll;
            if (!eventResponse) return;
            if (eventResponse.success && eventResponse.allSeenOf) {
              store.dispatch(clearUnread(eventResponse.allSeenOf));
            }
            break;
          }

          default:
            break;
        }
      });
      return;
    }

    if (setLoginStatus.match(action) && action.payload === "unauthenticated") {
      callHandlers?.disposeCall();
    }

    // DISCONNECT
    if (action.type === "socket/disconnect" && socket) {
      callHandlers?.disposeCall();
      socket.disconnect();
      socket = null;
      callHandlers = undefined;
    }

    if (simulateIceRestart.match(action)) {
      callHandlers?.simulateIceRestart();
      return next(action);
    }

    //call actions
    const isCallAction =
      initiateCall.match(action) ||
      acceptCall.match(action) ||
      rejectCall.match(action) ||
      cancelCall.match(action) ||
      endCall.match(action);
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

        const isActiveCall = [
          "initiating",
          "ringing",
          "connecting",
          "connected",
        ].includes(call.status);

        if (isActiveCall || call.isRequestingMedia) {
          return next(action);
        }

        const currentSocket = socket;

        store.dispatch(resetCall());

        store.dispatch(
          setCall({
            receiverId,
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

            const { call: latestCall } = store.getState() as {
              call: CallState;
            };

            if (
              socket !== currentSocket ||
              !currentSocket?.connected ||
              latestCall.status !== "initiating" ||
              latestCall.receiverId !== receiverId
            ) {
              return;
            }

            store.dispatch(
              setCall({
                isRequestingMedia: false,
              }),
            );

            currentSocket.emit("call:initiate", {
              receiverId,
              type,
            });
          } catch (error) {
            const { call: latestCall } = store.getState() as {
              call: CallState;
            };

            if (
              latestCall.status !== "initiating" ||
              latestCall.receiverId !== receiverId
            ) {
              return;
            }

            const message = getMediaErrorMessage(error);

            webRTCService.cleanup();

            store.dispatch(
              setCall({
                status: "failed",
                isRequestingMedia: false,
                error: message,
              }),
            );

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

        store.dispatch(
          setCall({
            isRequestingMedia: true,
            error: null,
          }),
        );

        void (async () => {
          try {
            await webRTCService.initializeLocalStream();

            const { call: latestCall } = store.getState() as {
              call: CallState;
            };

            if (
              socket !== currentSocket ||
              !currentSocket?.connected ||
              latestCall.callId !== callId ||
              latestCall.status !== "ringing"
            ) {
              return;
            }

            store.dispatch(
              setCall({
                isRequestingMedia: false,
              }),
            );

            currentSocket.emit("call:accept", {
              callId,
            });
          } catch (error) {
            const { call: latestCall } = store.getState() as {
              call: CallState;
            };

            if (
              latestCall.callId !== callId ||
              latestCall.status !== "ringing"
            ) {
              return;
            }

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

      // Reject incoming call
      if (
        rejectCall.match(action) &&
        status === "ringing" &&
        direction === "incoming"
      ) {
        socket.emit("call:reject", { callId });
      }

      // Cancel outgoing call
      if (
        cancelCall.match(action) &&
        status === "ringing" &&
        direction === "outgoing"
      ) {
        socket.emit("call:cancel", { callId });
      }

      // End accepted call
      if (
        endCall.match(action) &&
        ["connecting", "connected"].includes(status)
      ) {
        socket.emit("call:end", { callId });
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
