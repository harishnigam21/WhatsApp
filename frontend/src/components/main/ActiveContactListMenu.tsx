import { useUnFocus } from "@/hooks/useUnFocus";
import { useChatSettings } from "@/hooks/useChatSettings";
import { useAppSelector } from "@/redux/Store";
import type { ChatPreference } from "@/redux/slices/ChatSlice";
import {
  Archive,
  ArchiveRestore,
  BellOff,
  Bell,
  BookCopy,
  CircleMinus,
  HeartPlus,
  HeartMinus,
  MessageSquareText,
  Pin,
  PinOff,
  Trash,
  UserPlus,
} from "lucide-react";
import { useRef } from "react";
import toast from "react-hot-toast";
import type { ChatAction } from "./ChatActionDialog";

export default function ActiveContactListMenu({
  setOptions,
  contactId,
  contactName,
  archived,
  triggerId,
  canSave,
  onAction,
}: {
  setOptions: React.Dispatch<React.SetStateAction<boolean>>;
  contactId: string;
  contactName: string;
  archived: boolean;
  triggerId: string;
  canSave: boolean;
  onAction: (action: ChatAction) => void;
}) {
  const optionRef = useRef<HTMLOListElement>(null);
  const settings = useChatSettings(contactId, contactName);
  const preference = useAppSelector((state) => state.chat.preferences?.[contactId]);
  useUnFocus(triggerId, setOptions, optionRef);

  const save = async (changes: Partial<ChatPreference>) => {
    if (await settings.savePreference(changes)) setOptions(false);
    else toast.error("Couldn't update the chat. Try again.");
  };

  return (
    <ol
      ref={optionRef}
      onClick={(event) => event.stopPropagation()}
      className="flex flex-col items-center gap-1 border border-borderhl/40 rounded-xl absolute top-5 right-0 bg-[color-mix(in_srgb,var(--color-bgpri)_100%,var(--color-borderhl)_40%)] whitespace-nowrap min-w-fit p-1 z-50"
    >
      {[
        { icon: archived ? ArchiveRestore : Archive, name: archived ? "Unarchive chat" : "Archive chat", changes: { archived: !archived } },
        { icon: preference?.muted ? Bell : BellOff, name: preference?.muted ? "Unmute notifications" : "Mute notifications", changes: { muted: !preference?.muted } },
        { icon: preference?.pinned ? PinOff : Pin, name: preference?.pinned ? "Unpin chat" : "Pin chat", changes: { pinned: !preference?.pinned } },
        { icon: MessageSquareText, name: preference?.markedUnread ? "Clear unread marker" : "Mark as unread", changes: { markedUnread: !preference?.markedUnread } },
        { icon: preference?.favorite ? HeartMinus : HeartPlus, name: preference?.favorite ? "Remove from favorites" : "Add to favorites", changes: { favorite: !preference?.favorite } },
        { icon: BookCopy, name: "Add to list" },
      ].map(({ icon: Icon, name, changes }) => (
        <li key={name} className="w-full">
          <button type="button" disabled={!changes || settings.savingPreference} onClick={() => { if (changes) void save(changes); }} className="flex w-full items-center gap-2 rounded-md px-3 py-2 text-left text-sm font-medium enabled:hover:bg-borderhl/40 disabled:opacity-50">
            <Icon size={16} aria-hidden />
            {name}
          </button>
        </li>
      ))}
      {([
        ...(canSave ? [{ icon: UserPlus, name: "Save contact", action: "save" as const }] : []),
        { icon: CircleMinus, name: "Clear chat", action: "clear" as const },
        { icon: Trash, name: "Delete conversation", action: "delete" as const },
      ]).map(({ icon: Icon, name, action }) => (
        <li key={action} className="w-full">
          <button type="button" onClick={() => onAction(action)} className="flex w-full items-center gap-2 rounded-md px-3 py-2 text-left text-sm font-medium hover:bg-borderhl/40">
            <Icon size={16} aria-hidden />
            {name}
          </button>
        </li>
      ))}
    </ol>
  );
}
