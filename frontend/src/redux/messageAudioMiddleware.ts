import { isAnyOf, type Middleware } from "@reduxjs/toolkit";
import { playMessageSound } from "@/services/MessageAudio";
import ChatSlice, {
  addReceiverMessage,
  addSenderMessage,
  markAllSeen,
  markSeen,
  markSemiSeen,
} from "./slices/ChatSlice";

const isReceipt = isAnyOf(markAllSeen, markSeen, markSemiSeen);

export const messageAudioMiddleware: Middleware<{}, { chat: ReturnType<typeof ChatSlice> }> =
  (store) => (next) => (action) => {
    const { chat } = store.getState();
    const result = next(action);
    const selected = chat.selectedContact;
    const isOpen = (id: string) =>
      selected?._id === id && chat.rightPartActive &&
      typeof document !== "undefined" && document.visibilityState === "visible";

    if (addReceiverMessage.match(action)) {
      const { data } = action.payload;
      const contact = chat.activeContacts.find(({ _id }) => _id === data.sender_id);
      const duplicate = action.payload.alreadyReceived || contact?.lastMessage._id === data._id ||
        (selected?._id === data.sender_id && selected.messages.some(({ _id }) => _id === data._id));
      if (!duplicate && data.sender_id !== data.receiver_id && !chat.preferences?.[data.sender_id]?.muted) {
        playMessageSound(isOpen(data.sender_id) ? "receivedInChat" : "received");
      }
    } else if (addSenderMessage.match(action) && action.payload.localSend) {
      const { data } = action.payload;
      playMessageSound("sent");
      if (data.sender_id !== data.receiver_id && data.seen !== "unseen" && isOpen(data.receiver_id)) {
        playMessageSound("delivered", 0.09);
      }
    } else if (isReceipt(action) && selected && isOpen(selected._id)) {
      const newlyDelivered = selected.messages.some((message) => {
        if (message.receiver_id !== selected._id ||
          message.sender_id === selected._id || message.seen !== "unseen") return false;
        if (markSemiSeen.match(action)) {
          return action.payload.receiver_id === selected._id && action.payload.messageIds.includes(message._id);
        }
        if (markSeen.match(action)) {
          return action.payload.receiver_id === selected._id && action.payload.msg_id === message._id;
        }
        if (!markAllSeen.match(action)) return false;
        if (typeof action.payload === "string") return action.payload === selected._id;
        return action.payload.contactId === selected._id &&
          (!action.payload.messageIds || action.payload.messageIds.includes(message._id));
      });
      if (newlyDelivered) playMessageSound("delivered");
    }
    return result;
  };
