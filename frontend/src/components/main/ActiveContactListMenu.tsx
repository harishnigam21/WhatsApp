import { useUnFocus } from "@/hooks/useUnFocus";
import { useChatSettings } from "@/hooks/useChatSettings";
import {
  Archive,
  ArchiveRestore,
  BellOff,
  BookCopy,
  CircleMinus,
  HeartPlus,
  MessageSquareText,
  Pin,
  Trash,
} from "lucide-react";
import { useRef } from "react";
import toast from "react-hot-toast";

export default function ActiveContactListMenu({
  setOptions,
  contactId,
  contactName,
  archived,
  triggerId,
}: {
  setOptions: React.Dispatch<React.SetStateAction<boolean>>;
  contactId: string;
  contactName: string;
  archived: boolean;
  triggerId: string;
}) {
  const optionRef = useRef<HTMLOListElement>(null);
  const settings = useChatSettings(contactId, contactName);
  useUnFocus(triggerId, setOptions, optionRef);

  const toggleArchive = async () => {
    if (await settings.savePreference({ archived: !archived })) setOptions(false);
    else toast.error(archived ? "Couldn’t unarchive the chat." : "Couldn’t archive the chat.");
  };
  const ArchiveIcon = archived ? ArchiveRestore : Archive;

  return (
    <ol
      ref={optionRef}
      onClick={(event) => event.stopPropagation()}
      className="flex flex-col items-center gap-1 border border-borderhl/40 rounded-xl absolute top-5 right-0 bg-[color-mix(in_srgb,var(--color-bgpri)_100%,var(--color-borderhl)_40%)] whitespace-nowrap min-w-fit p-1 z-50"
    >
      <li className="w-full">
        <button type="button" disabled={settings.savingPreference} onClick={() => void toggleArchive()} className="flex w-full items-center gap-2 rounded-md px-3 py-2 text-left text-sm font-medium hover:bg-borderhl/40 disabled:opacity-50">
          <ArchiveIcon size={16} aria-hidden />
          {archived ? "Unarchive chat" : "Archive chat"}
        </button>
      </li>
      {[
        { icon: BellOff, name: "Mute Notifications" },
        { icon: Pin, name: "Pin Chat" },
        { icon: MessageSquareText, name: "Mark as unread" },
        { icon: HeartPlus, name: "Add to favorites" },
        { icon: BookCopy, name: "Add to list" },
        { icon: CircleMinus, name: "Clear Chat" },
        { icon: Trash, name: "Delete Chat" },
      ].map((item, i) => (
        <li
          key={`activecontactlist/menu/${i}`}
          className="py-2 px-3 rounded-md hover:bg-borderhl/40 active:bg-borderhl/40 flex items-center gap-2 font-medium w-full cursor-pointer"
        >
          <span>
            <item.icon size={16} />
          </span>
          <p className="text-[14px]">{item.name}</p>
        </li>
      ))}
    </ol>
  );
}
