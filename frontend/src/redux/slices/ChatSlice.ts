import { createSlice, PayloadAction } from "@reduxjs/toolkit";
export interface AttachmentType {
  _id: string;
  url: string;
  thumbnail: string | null;
  public_id: string;
  resource_type: string;
  type: string;
  name: string;
  createdAt: Date;
  size: number;
  tags: string[];
  message: string;
}
export interface MessageType {
  _id: string;
  receiver_id: string;
  sender_id: string;
  content: string | null;
  expiresAt?: string;
  replyToId?: string;
  replyPreview?: { senderId: string; content: string | null; hasAttachments: boolean; expiresAt?: string };
  forwarded?: boolean;
  pinned?: boolean;
  reactions?: { userId: string; emoji: string }[];
  reactionRevision?: number;
  attachments?: AttachmentType[];
  seen: "seen" | "unseen" | "semiseen";
  starred: boolean;
  deletedFor?: boolean;
  inTrash?: boolean;
  deletedForEveryone?: boolean;
  createdAt: Date;
}
export interface Contact {
  _id: string;
  name: string;
  pic: string;
  member: boolean;
  fullPhone: string;
}
export interface ActiveContact {
  _id: string;
  name: string;
  pic: string;
  lastSeen: Date;
  lastMessage: MessageType;
  unread: number;
  fullPhone: string;
  saved?: boolean;
}
export interface ChatPreference {
  contactId: string;
  archived?: boolean;
  pinned?: boolean;
  markedUnread?: boolean;
  muted: boolean;
  favorite: boolean;
  restricted: boolean;
  blocked: boolean;
  theme: "default" | "slate" | "plum";
  list: string;
}
export interface selectedContactType {
  _id: string;
  name: string;
  saved?: boolean;
  phone: string;
  phoneCode: string;
  pic: string | null;
  banner: string | null;
  bio: string;
  lastSeen: Date;
  messages: MessageType[];
  next: string;
  status: boolean;
  disappearing?: { seconds: number; updatedAt?: string };
}
interface initialStateType {
  selectedContact: selectedContactType | null;
  selectedContactLoading: boolean;
  Contacts: Contact[];
  activeContacts: ActiveContact[];
  cachedUrls: Record<string, string>;
  selectedFor: boolean;
  selectionFor: string[];
  selectedFileIndex: string | null;
  rightPartActive: boolean;
  sync: { version: number; contactId?: string };
  preferences: Record<string, ChatPreference> | null;
}
const initialState: initialStateType = {
  selectedContact: null,
  selectedContactLoading: false,
  Contacts: [],
  activeContacts: [],
  cachedUrls: {},
  selectedFor: false,
  selectionFor: [],
  selectedFileIndex: null,
  rightPartActive: false,
  sync: { version: 0 },
  preferences: null,
};
function mergeMessageUpdate(current: MessageType | undefined, update: MessageType): MessageType {
  if (!current || current._id !== update._id) return update;
  if (current.deletedFor || current.deletedForEveryone || current.inTrash) return current;
  const currentReactionsAreNewer = (current.reactionRevision ?? 0) > (update.reactionRevision ?? 0);
  return {
    ...current,
    ...update,
    ...(current.seen === "seen" ? { seen: "seen" } : {}),
    ...(currentReactionsAreNewer ? { reactions: current.reactions, reactionRevision: current.reactionRevision } : {}),
  };
}

const ChatSlice = createSlice({
  name: "chat",
  initialState,
  reducers: {
    setChatPreferences: (state, action: PayloadAction<ChatPreference[]>) => {
      state.preferences = Object.fromEntries(action.payload.map((item) => [item.contactId, item]));
    },
    updateChatPreference: (state, action: PayloadAction<ChatPreference>) => {
      state.preferences ??= {};
      state.preferences[action.payload.contactId] = action.payload;
    },
    requestChatSync: (state, action: PayloadAction<string | undefined>) => {
      state.sync = { version: state.sync.version + 1, contactId: action.payload };
    },
    setSelectedContact: (state, action: PayloadAction<selectedContactType>) => {
      const previous = state.selectedContact?._id === action.payload._id ? state.selectedContact.disappearing : undefined;
      state.selectedContact = previous?.updatedAt && previous.updatedAt > (action.payload.disappearing?.updatedAt ?? "")
        ? { ...action.payload, disappearing: previous } : action.payload;
    },
    updateChatTimer: (state, { payload }: PayloadAction<{ contactId: string; seconds: number; updatedAt: string }>) => {
      const contact = state.selectedContact;
      if (contact?._id === payload.contactId && (contact.disappearing?.updatedAt ?? "") <= payload.updatedAt) {
        contact.disappearing = { seconds: payload.seconds, updatedAt: payload.updatedAt };
      }
    },
    pruneExpiredMessages: (state, { payload }: PayloadAction<{ now: number; id?: string }>) => {
      const expired = (value?: string) => Boolean(value && Date.parse(value) <= payload.now);
      const removed = new Set<string>(payload.id ? [payload.id] : []);
      const chat = state.selectedContact;
      if (chat) {
        for (const message of chat.messages) if (expired(message.expiresAt)) removed.add(message._id);
        if (removed.size) {
          chat.messages = chat.messages.filter(({ _id }) => !removed.has(_id));
          state.selectionFor = state.selectionFor.filter((id) => !removed.has(id));
        }
        for (const message of chat.messages) {
          if ((message.replyToId && removed.has(message.replyToId)) || expired(message.replyPreview?.expiresAt)) {
            message.replyPreview = undefined;
          }
        }
      }
      for (const contact of state.activeContacts) {
        const last = contact.lastMessage;
        if (removed.has(last._id) || expired(last.expiresAt)) {
          const previous = chat?._id === contact._id ? chat.messages.at(-1) : undefined;
          contact.lastMessage = previous ?? { ...last, content: "", attachments: [], deletedFor: true, expiresAt: undefined };
        }
      }
    },
    setSelectedContactLoading: (state, action: PayloadAction<boolean>) => {
      state.selectedContactLoading = action.payload;
    },
    setRightPartActive: (state, action: PayloadAction<boolean>) => {
      state.rightPartActive = action.payload;
    },
    clearSelectedContact: (state) => {
      state.selectedContact = null;
    },
    markUserOffline: (
      state,
      action: PayloadAction<{ userId: string; lastSeen: Date }>,
    ) => {
      if (state.selectedContact?._id == action.payload.userId) {
        state.selectedContact.status = false;
        state.selectedContact.lastSeen = action.payload.lastSeen;
      }
    },
    markUserOnline: (state, action: PayloadAction<string>) => {
      if (state.selectedContact?._id == action.payload) {
        state.selectedContact.status = true;
      }
    },
    setContact: (state, action: PayloadAction<Contact[]>) => {
      state.Contacts = action.payload;
    },
    setActiveContact: (state, action: PayloadAction<ActiveContact[]>) => {
      state.activeContacts = action.payload;
    },
    mergeInitialContacts: (state, action: PayloadAction<ActiveContact[]>) => {
      const contacts = new Map(action.payload.map((contact) => [contact._id, contact]));
      for (const current of state.activeContacts) {
        const fetched = contacts.get(current._id);
        if (!fetched || (current.lastMessage?._id && current.lastMessage._id !== fetched.lastMessage?._id &&
          Date.parse(String(current.lastMessage.createdAt)) >= Date.parse(String(fetched.lastMessage?.createdAt)))) {
          contacts.set(current._id, current);
        }
      }
      state.activeContacts = [...contacts.values()];
    },
    addActiveContact: (state, action: PayloadAction<ActiveContact>) => {
      const newAC = action.payload;
      const findAC = state.activeContacts.findIndex(
        (item) => item._id === newAC._id,
      );
      if (findAC == -1) state.activeContacts.unshift(newAC);
    },
    addContact: (state, action: PayloadAction<Contact>) => {
      const contact = action.payload;
      if (state.selectedContact?._id === contact._id) {
        state.selectedContact.name = contact.name;
        state.selectedContact.saved = true;
      }
      const inACList = state.activeContacts.findIndex(
        (item) => item.fullPhone === contact.fullPhone,
      );
      if (inACList !== -1) {
        state.activeContacts[inACList] = {
          ...state.activeContacts[inACList],
          name: contact.name,
          pic: contact.pic,
          saved: true,
        };
      }
      const findContact = state.Contacts.findIndex(
        (item) => item._id === contact._id,
      );
      if (findContact == -1) {
        state.Contacts.unshift(contact);
      } else {
        state.Contacts[findContact] = contact;
      }
    },
    removeSavedContact: (state, action: PayloadAction<string>) => {
      const phone = action.payload;
      state.Contacts = state.Contacts.filter((contact) => contact.fullPhone !== phone);
      const active = state.activeContacts.find((contact) => contact.fullPhone === phone);
      if (active) {
        active.saved = false;
        active.name = phone;
        active.pic = "";
      }
      const selected = state.selectedContact;
      if (selected && `${selected.phoneCode}${selected.phone}` === phone) {
        selected.saved = false;
        selected.name = phone;
        selected.pic = null;
        selected.banner = null;
      }
    },
    bulkAddContact: (state, action: PayloadAction<Contact[]>) => {
      const newContact = action.payload;
      const newContactIds = newContact.map((item) => item._id);
      const existingContact = state.Contacts;
      state.Contacts = [
        ...newContact,
        ...existingContact.filter((item) => !newContactIds.includes(item._id)),
      ];
    },
    deleteContact: (state, action: PayloadAction<string>) => {
      const id = action.payload;
      state.Contacts = state.Contacts.filter((item) => item._id !== id);
    },
    addReceiverMessage: (
      state,
      action: PayloadAction<{
        data: MessageType;
        sender?: Pick<ActiveContact, "_id" | "name" | "pic" | "lastSeen" | "fullPhone">;
        alreadyCounted?: boolean;
        alreadyReceived?: boolean;
      }>,
    ) => {
      const data = action.payload.data;
      if (data.sender_id === data.receiver_id) return;
      const sender = action.payload.sender;
      const contact = state.activeContacts.find(({ _id }) => _id === data.sender_id);
      const selected = state.selectedContact?._id === data.sender_id ? state.selectedContact : null;
      const current = selected?.messages.find(({ _id }) => _id === data._id);
      const alreadyListed = contact?.lastMessage._id === data._id;
      const unreadIncrement = !action.payload.alreadyCounted && !current && !alreadyListed && data.seen !== "seen" ? 1 : 0;
      const message = mergeMessageUpdate(current, data);
      if (contact) {
        if (alreadyListed || !Number.isFinite(Date.parse(String(contact.lastMessage.createdAt))) ||
          Date.parse(String(message.createdAt)) >= Date.parse(String(contact.lastMessage.createdAt))) {
          contact.lastMessage = mergeMessageUpdate(contact.lastMessage, message);
        }
        contact.unread += unreadIncrement;
      } else if (sender?._id === data.sender_id) {
        state.activeContacts.unshift({ ...sender, unread: unreadIncrement, lastMessage: message });
      }
      if (selected) {
        if (current) {
          selected.messages = selected.messages.map((item) => item._id === data._id ? message : item);
        } else {
          selected.messages.push(message);
          selected.messages.sort((a, b) => Date.parse(String(a.createdAt)) - Date.parse(String(b.createdAt)));
        }
      }
    },
    addSenderMessage: (
      state,
      action: PayloadAction<{
        data: MessageType;
        recipient?: Pick<ActiveContact, "_id" | "name" | "lastSeen" | "fullPhone"> & { pic: string | null };
        localSend?: boolean;
      }>,
    ) => {
      const { data, recipient } = action.payload;
      const findInActiveContact = state.activeContacts.findIndex(
        (item) => item._id == data.receiver_id,
      );
      if (findInActiveContact !== -1) {
        const chat = state.activeContacts[findInActiveContact];
        if (new Date(data.createdAt).getTime() >= new Date(chat.lastMessage.createdAt).getTime()) {
          chat.lastMessage = mergeMessageUpdate(chat.lastMessage, data);
        }
      } else if (recipient?._id === data.receiver_id) {
        state.activeContacts.unshift({ ...recipient, pic: recipient.pic ?? "", lastMessage: data, unread: 0 });
      } else if (state.selectedContact?._id === data.receiver_id) {
        const contact = state.selectedContact;
        state.activeContacts.unshift({
          _id: contact._id, name: contact.name, pic: contact.pic ?? "",
          fullPhone: contact.phoneCode + contact.phone, lastSeen: contact.lastSeen,
          lastMessage: data, unread: 0,
        });
      }
      if (state.selectedContact?._id == data.receiver_id) {
        const messages = state.selectedContact.messages;
        const existing = messages.findIndex(({ _id }) => _id === data._id);
        if (existing >= 0) messages[existing] = mergeMessageUpdate(messages[existing], data);
        else {
          messages.push(data);
          messages.sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime());
        }
      }
    },
    markAllSeen: (state, action: PayloadAction<string | { contactId: string; messageIds?: string[] }>) => {
      const { contactId, messageIds } = typeof action.payload === "string" ? { contactId: action.payload } : action.payload;
      const seenIds = messageIds ? new Set(messageIds) : null;
      const wasRead = (item: MessageType) => item.receiver_id === contactId && (!seenIds || seenIds.has(item._id));
      if (contactId === state.selectedContact?._id) {
        state.selectedContact.messages.forEach((item) => {
          if (wasRead(item)) item.seen = "seen";
        });
      }
      const last = state.activeContacts.find(({ _id }) => _id === contactId)?.lastMessage;
      if (last && wasRead(last)) last.seen = "seen";
    },
    markAllSeenBYViewer: (state, action: PayloadAction<string>) => {
      const id = action.payload;
      if (id == state.selectedContact?._id) {
        state.selectedContact.messages.forEach((item) => {
          if (item.receiver_id == id) item.seen = "seen";
        });
      }
      const findInActiveContact = state.activeContacts.findIndex(
        (item) => item._id == id,
      );
      if (findInActiveContact !== -1) {
        state.activeContacts[findInActiveContact].lastMessage.seen = "seen";
      }
    },
    markSeen: (
      state,
      action: PayloadAction<{
        msg_id: string;
        receiver_id: string;
      }>,
    ) => {
      const findInActiveContact = state.activeContacts.findIndex(
        (item) => item._id == action.payload.receiver_id,
      );
      if (state.selectedContact?._id == action.payload.receiver_id) {
        state.selectedContact.messages = state.selectedContact.messages.map(
          (item) => {
            if (item._id == action.payload.msg_id) {
              return { ...item, seen: "seen" };
            }
            return item;
          },
        );
      }
      if (
        findInActiveContact !== -1 &&
        state.activeContacts[findInActiveContact].lastMessage._id ==
          action.payload.msg_id
      ) {
        state.activeContacts[findInActiveContact].lastMessage.seen = "seen";
      }
    },
    markSemiSeen: (
      state,
      action: PayloadAction<{ messageIds: string[]; receiver_id: string }>,
    ) => {
      const receiver_id = action.payload.receiver_id;
      const messageIds = action.payload.messageIds;
      if (state.selectedContact?._id == receiver_id) {
        state.selectedContact.messages.forEach((item) => {
          if (item.seen === "unseen" && messageIds.includes(item._id)) {
            item.seen = "semiseen";
          }
        });
      }
      const findInActiveContact = state.activeContacts.findIndex(
        (item) => item._id == receiver_id,
      );
      if (findInActiveContact !== -1) {
        const a = state.activeContacts[findInActiveContact].lastMessage;
        if (a.seen === "unseen" && messageIds.includes(a._id)) {
          a.seen = "semiseen";
        }
      }
    },
    clearUnread: (state, action: PayloadAction<string>) => {
      const id = action.payload;
      const findInActiveContact = state.activeContacts.findIndex(
        (item) => item._id == id,
      );
      if (findInActiveContact !== -1)
        state.activeContacts[findInActiveContact].unread = 0;
    },
    updateChatUnread: (state, action: PayloadAction<{ contactId: string; unread: number; readMessageIds?: string[] }>) => {
      const { contactId, unread, readMessageIds } = action.payload;
      const chat = state.activeContacts.find(({ _id }) => _id === contactId);
      if (chat) chat.unread = unread;
      if (!readMessageIds?.length) return;
      const read = new Set(readMessageIds);
      if (chat && read.has(chat.lastMessage._id)) chat.lastMessage.seen = "seen";
      if (state.selectedContact?._id === contactId) {
        for (const message of state.selectedContact.messages) {
          if (read.has(message._id)) message.seen = "seen";
        }
      }
    },
    setCachedUrls: (state, action: PayloadAction<Record<string, string>>) => {
      const payload = action.payload;
      state.cachedUrls = { ...state.cachedUrls, ...payload };
    },
    setSelectedFor: (state, action: PayloadAction<boolean>) => {
      state.selectedFor = action.payload;
    },
    setSelectionFor: (state, action: PayloadAction<string>) => {
      const id = action.payload;

      let deleted = false;
      state.selectionFor = state.selectionFor.filter((item) => {
        if (item == id) {
          deleted = true;
          return false;
        } else {
          return true;
        }
      });
      if (!deleted) {
        state.selectionFor.push(id);
      }
    },
    clearSelectionFor: (state) => {
      state.selectionFor = [];
    },
    starMsg: (state, action: PayloadAction<{ id: string }>) => {
      const messageID = action.payload.id;
      const userId = state.selectedContact?._id;
      if (!userId || !state.selectedContact) return;
      state.selectedContact.messages = state.selectedContact?.messages.map(
        (item) => {
          if (item._id === messageID) {
            return { ...item, starred: true };
          } else {
            return item;
          }
        },
      );
    },
    unstarMsg: (state, action: PayloadAction<{ id: string }>) => {
      const messageID = action.payload.id;
      const userId = state.selectedContact?._id;
      if (!userId || !state.selectedContact) return;
      state.selectedContact.messages = state.selectedContact?.messages.map(
        (item) => {
          if (item._id === messageID) {
            return { ...item, starred: false };
          } else {
            return item;
          }
        },
      );
    },
    deleteMsg: (
      state,
      action: PayloadAction<
        {
          _id: string;
          deletedFor: boolean;
          inTrash: boolean;
          deletedForEveryone: boolean;
          content: string;
          attachments: any[];
        }[]
      >,
    ) => {
      const updatedData = action.payload;
      if (!state.selectedContact) return;
      const sacl = state.activeContacts.findIndex(
        (item) => item._id === state.selectedContact?._id,
      );
      const hiddenIds = new Set(updatedData.filter((item) => item.deletedFor || item.deletedForEveryone || item.inTrash).map(({ _id }) => _id));
      let previousMessage: MessageType | null = null;
      state.selectedContact.messages = state.selectedContact.messages.reduce(
        (acc: MessageType[], item) => {
          const inUpdate = updatedData.find((inI) => inI._id === item._id);
          if (
            sacl !== -1 &&
            state.activeContacts[sacl].lastMessage._id == inUpdate?._id
          ) {
            if (inUpdate.inTrash) {
              state.activeContacts[sacl].lastMessage = previousMessage
                ? previousMessage
                : {
                    ...state.activeContacts[sacl].lastMessage,
                    ...inUpdate,
                    content: "-",
                    createdAt: "invalid" as unknown as Date,
                  };
            } else {
              state.activeContacts[sacl].lastMessage = {
                ...state.activeContacts[sacl].lastMessage,
                ...inUpdate,
              };
            }
          }
          if (inUpdate) {
            if (inUpdate.deletedForEveryone || inUpdate.inTrash) {
              return acc;
            }
            acc.push({ ...item, ...inUpdate, ...(inUpdate.deletedFor ? { replyPreview: undefined } : {}) });
          } else {
            acc.push(item.replyToId && hiddenIds.has(item.replyToId) ? { ...item, replyPreview: undefined } : item);
          }
          previousMessage = item;
          return acc;
        },
        [],
      );
    },
    deleteMsgR: (
      state,
      action: PayloadAction<{ ids: string[]; deletedBy: string }>,
    ) => {
      const ids = new Set(action.payload.ids);
      const deletedBy = action.payload.deletedBy;
      const sacl = state.activeContacts.findIndex(
        (item) => item._id === deletedBy,
      );
      const lastMessage = state.activeContacts[sacl]?.lastMessage;
      if (lastMessage && ids.has(lastMessage._id)) {
        state.activeContacts[sacl].lastMessage = {
          ...lastMessage,
          content: "This message was deleted",
          attachments: [],
          deletedFor: true,
        };
      }
      if (state.selectedContact?._id === deletedBy) {
        for (const message of state.selectedContact.messages) {
          if (ids.has(message._id)) {
            message.content = "This message was deleted";
            message.attachments = [];
            message.deletedFor = true;
            message.replyPreview = undefined;
          } else if (message.replyToId && ids.has(message.replyToId)) {
            message.replyPreview = undefined;
          }
        }
      }
    },
    updateMessageReactions: (state, action: PayloadAction<{ id: string; reactions: NonNullable<MessageType["reactions"]>; reactionRevision: number }>) => {
      const { id, reactions, reactionRevision } = action.payload;
      const message = state.selectedContact?.messages.find(({ _id }) => _id === id);
      if (message && (message.reactionRevision ?? 0) <= reactionRevision) {
        message.reactions = reactions;
        message.reactionRevision = reactionRevision;
      }
    },
    updateMessagePin: (state, action: PayloadAction<{ id: string; pinned: boolean }>) => {
      const { id, pinned } = action.payload;
      const message = state.selectedContact?.messages.find(({ _id }) => _id === id);
      if (message) message.pinned = pinned;
    },
    nextMessages: (
      state,
      action: PayloadAction<{ contactId: string; cursor: string; messages: MessageType[]; next: string }>,
    ) => {
      const messages = action.payload.messages;
      if (state.selectedContact?._id !== action.payload.contactId ||
        state.selectedContact.next !== action.payload.cursor) return;
      const existing = new Set(state.selectedContact.messages.map(({ _id }) => _id));
      state.selectedContact.messages = [
        ...messages.filter(({ _id }) => !existing.has(_id)),
        ...state.selectedContact.messages,
      ];
      state.selectedContact.next = action.payload.next;
    },
    setSelectedFileIndex: (state, action: PayloadAction<string>) => {
      state.selectedFileIndex = action.payload;
    },
    clearSelectedFileIndex: (state) => {
      state.selectedFileIndex = null;
    },
  },
});
export const {
  setChatPreferences,
  updateChatPreference,
  requestChatSync,
  setSelectedContact,
  updateChatTimer,
  pruneExpiredMessages,
  setSelectedContactLoading,
  clearSelectedContact,
  setContact,
  addContact,
  removeSavedContact,
  deleteContact,
  setActiveContact,
  mergeInitialContacts,
  addActiveContact,
  addSenderMessage,
  addReceiverMessage,
  markAllSeen,
  markSeen,
  clearUnread,
  updateChatUnread,
  markUserOffline,
  markUserOnline,
  markSemiSeen,
  setCachedUrls,
  setSelectedFor,
  setSelectionFor,
  clearSelectionFor,
  starMsg,
  unstarMsg,
  deleteMsg,
  deleteMsgR,
  updateMessageReactions,
  updateMessagePin,
  nextMessages,
  setSelectedFileIndex,
  clearSelectedFileIndex,
  setRightPartActive,
  bulkAddContact,
} = ChatSlice.actions;
export default ChatSlice.reducer;
