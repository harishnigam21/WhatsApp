import useApi from "@/hooks/useApi";
import { MessageType, nextMessages } from "@/redux/slices/ChatSlice";
import { useAppSelector } from "@/redux/Store";
import toast from "react-hot-toast";
import { useDispatch } from "react-redux";
import { useLayoutEffect, useRef } from "react";

export const NextMessages = () => {
  const dispatch = useDispatch();
  const { sendRequest, loading } = useApi();
  const selectedContact = useAppSelector((store) => store.chat.selectedContact);
  const pending = useRef(new Set<string>());
  const anchor = useRef<{ contactId: string; cursor: string; id: string; top: number; container: HTMLElement } | undefined>(undefined);

  useLayoutEffect(() => {
    const saved = anchor.current;
    if (!saved) return;
    if (selectedContact?._id !== saved.contactId) {
      anchor.current = undefined;
      return;
    }
    if (selectedContact.next === saved.cursor) return;
    anchor.current = undefined;
    const row = document.getElementById(saved.id);
    if (row && saved.container.contains(row)) {
      saved.container.scrollTop += row.getBoundingClientRect().top - saved.top;
    }
  }, [selectedContact]);

  const handleNextMessages = async () => {
    if (!selectedContact) return;
    if (!selectedContact.next) {
      toast.error("no more previous messages");
      return;
    }
    const { _id: contactId, next: cursor } = selectedContact;
    const key = `${contactId}:${cursor}`;
    if (pending.current.has(key)) return;
    pending.current.add(key);
    try {
      const result = await sendRequest(`api/chat/${contactId}?cursor=${encodeURIComponent(cursor)}`);
      const data = result.data as { messages: MessageType[]; next: string } | null;
      if (result.success && data) {
        const first = selectedContact.messages[0];
        const id = first && `message/${first._id}`;
        const row = id && document.getElementById(id);
        const container = row && row.closest<HTMLElement>("[data-chat-scroll]");
        if (id && row && container) anchor.current = { contactId, cursor, id, container, top: row.getBoundingClientRect().top };
        dispatch(nextMessages({ ...data, contactId, cursor }));
      } else toast.error("Could not load older messages");
    } finally {
      pending.current.delete(key);
    }
  };

  return { handleNextMessages, loading };
};
