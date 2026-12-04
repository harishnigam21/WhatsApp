import useApi from "@/hooks/useApi";
import { useAppDispatch } from "@/redux/Store";
import { updateChatPreference, type ChatPreference, type MessageType } from "@/redux/slices/ChatSlice";
import { useState } from "react";

type PreferenceChanges = Partial<Omit<ChatPreference, "contactId">>;
type MessagePage = { messages: MessageType[]; next: string | null };

export function useChatSettings(contactId: string, contactName: string) {
  const dispatch = useAppDispatch();
  const prefs = useApi<ChatPreference>();
  const messages = useApi<MessagePage>();
  const [exporting, setExporting] = useState(false);
  const api = `api/chat/${contactId}`;

  const savePreference = async (changes: PreferenceChanges) => {
    const result = await prefs.sendRequest(`${api}/preferences`, "PATCH", changes);
    if (!result.success || !result.data) return false;
    dispatch(updateChatPreference(result.data));
    return true;
  };

  const exportChat = async () => {
    if (exporting) return false;
    setExporting(true);
    try {
      const lines: string[][] = [];
      let cursor: string | null = null;
      const visited = new Set<string>();
      do {
        const target = cursor ? `${api}?limit=50&cursor=${encodeURIComponent(cursor)}` : `${api}?limit=50`;
        const result = await messages.sendRequest(target);
        const page = result.data;
        if (!result.success || !page || !Array.isArray(page.messages) || (page.next && visited.has(page.next))) return false;
        lines.push(page.messages.filter((message) => !message.deletedFor && !message.deletedForEveryone).map((message) => {
          const sender = message.sender_id === contactId ? contactName : "You";
          const attachments = message.attachments?.map(({ name }) => `[Attachment: ${name || "file"}]`).join(" ");
          return `[${new Date(message.createdAt).toLocaleString()}] ${sender}: ${[message.content, attachments].filter(Boolean).join(" ")}`;
        }));
        cursor = page.next;
        if (cursor) visited.add(cursor);
      } while (cursor);
      const url = URL.createObjectURL(new Blob([lines.reverse().flat().join("\n")], { type: "text/plain;charset=utf-8" }));
      const download = document.createElement("a");
      download.href = url;
      download.download = "chat-history.txt";
      download.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      return true;
    } catch {
      return false;
    } finally {
      setExporting(false);
    }
  };

  return { savePreference, savingPreference: prefs.loading, exportChat, exporting };
}
