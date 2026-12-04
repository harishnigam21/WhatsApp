"use client";
import {
  clearSelectedContact,
  clearSelectionFor,
  selectedContactType,
  setRightPartActive,
  setSelectedContact,
  setSelectedContactLoading,
  setSelectedFor,
} from "@/redux/slices/ChatSlice";
import { setInviteTemplate } from "@/redux/slices/LayoutSlice";
import { sendSocketRequest } from "@/redux/slices/SocketSlice";
import { useAppDispatch, useAppSelector } from "@/redux/Store";
import { useRouter } from "next/navigation";
import { useEffect, useRef } from "react";

export default function Shell({
  dataChat,
  invite,
}: {
  dataChat: selectedContactType | null;
  invite: boolean;
}) {
  const dispatch = useAppDispatch();
  const user = useAppSelector((store) => store.user.userInfo?._id);
  const isConnected = useAppSelector((state) => state.socket.isConnected);
  const unread = useAppSelector((store) => store.chat.activeContacts.find(({ _id }) => _id === dataChat?._id)?.unread);
  const selectedChat = useAppSelector((store) => store.chat.selectedContact);
  const chatVisible = useAppSelector((store) => store.chat.rightPartActive && store.layout.mainLayout.rightpart);
  const router = useRouter();
  const sync = useAppSelector((store) => store.chat.sync);
  const handledSync = useRef(sync.version);

  useEffect(() => {
    if (handledSync.current === sync.version) return;
    handledSync.current = sync.version;
    if (dataChat?._id && (!sync.contactId || sync.contactId === dataChat._id)) router.refresh();
  }, [dataChat?._id, router, sync]);

  useEffect(() => {
    dispatch(setInviteTemplate(invite));
    if (invite) {
      dispatch(clearSelectedContact());
      dispatch(setRightPartActive(true));
      dispatch(setSelectedContactLoading(false));
      return () => { dispatch(setInviteTemplate(false)); };
    }
    if (!dataChat) {
      dispatch(clearSelectedContact());
      router.push("/");
    } else {
      dispatch(setSelectedContact(dataChat));
      dispatch(setSelectedContactLoading(false));
      dispatch(setSelectedFor(false));
      dispatch(clearSelectionFor());
    }
    return () => {
      dispatch(clearSelectedContact());
    };
  }, [dispatch, dataChat, invite, router]);
  const contactId = dataChat?._id;
  const renderedMessages = selectedChat?._id === contactId ? selectedChat?.messages : undefined;
  const throughMessageId = renderedMessages?.at(-1)?._id;
  const renderedMessageCount = renderedMessages?.length;
  const hasUnread = unread === undefined
    ? Boolean(renderedMessages?.some((message) => message.sender_id === contactId &&
      message.receiver_id === user && message.seen !== "seen" && !message.deletedFor && !message.deletedForEveryone))
    : unread > 0;
  useEffect(() => {
    if (!chatVisible || !isConnected || !user || !contactId || !throughMessageId || !hasUnread) return;
    let timer: number | undefined;
    const readWhenVisible = () => {
      window.clearTimeout(timer);
      if (document.visibilityState !== "visible") return;
      // Batch bursts of messages and use the latest rendered message as the read boundary.
      timer = window.setTimeout(() => {
        if (document.visibilityState !== "visible") return;
        dispatch(sendSocketRequest({ event: "seenAll", data: { sender_id: contactId, throughMessageId } }));
      }, 100);
    };
    readWhenVisible();
    document.addEventListener("visibilitychange", readWhenVisible);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", readWhenVisible);
    };
  }, [chatVisible, contactId, dispatch, hasUnread, isConnected, renderedMessageCount, throughMessageId, unread, user]);
  return null;
}
