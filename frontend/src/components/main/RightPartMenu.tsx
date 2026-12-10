import { useUnFocus } from "@/hooks/useUnFocus";
import { useChatSettings } from "@/hooks/useChatSettings";
import { clearSelectedContact, setSelectedFor } from "@/redux/slices/ChatSlice";
import { updateMainLayout } from "@/redux/slices/LayoutSlice";
import { useAppDispatch, useAppSelector } from "@/redux/Store";
import {
  Archive,
  ArchiveRestore,
  BookCopy,
  CircleX,
  CircleMinus,
  ClockFading,
  Download,
  Heart,
  Info,
  Palette,
  Search,
  SquareCheck,
  Trash,
  UserPlus,
  Video,
} from "lucide-react";
import { useRouter } from "next/navigation";
import { useRef } from "react";
import toast from "react-hot-toast";
import type { ContactInfoView } from "./ContactInfo";

export default function RightPartMenu({
  contactId,
  contactName,
  setOptions,
  openContactInfo,
}: {
  contactId: string;
  contactName: string;
  setOptions: React.Dispatch<React.SetStateAction<boolean>>;
  openContactInfo: (view: ContactInfoView) => void;
}) {
  const optionRef = useRef<HTMLOListElement>(null);
  const dispatch = useAppDispatch();
  const router = useRouter();
  const preference = useAppSelector((state) => state.chat.preferences?.[contactId]);
  const canSave = useAppSelector((state) => state.user.userInfo?._id !== contactId &&
    Boolean(state.chat.selectedContact?.phone) && !state.chat.selectedContact?.saved &&
    !state.chat.Contacts.some((contact) => contact.member && contact._id === contactId));
  const settings = useChatSettings(contactId, contactName);
  useUnFocus("rightellipsis", setOptions, optionRef);

  const open = (view: ContactInfoView) => {
    openContactInfo(view);
    setOptions(false);
  };

  const toggleFavorite = async () => {
    if (await settings.savePreference({ favorite: !preference?.favorite })) setOptions(false);
    else toast.error("Couldn’t update favorites. Try again.");
  };

  const exportChat = async () => {
    if (await settings.exportChat()) setOptions(false);
    else toast.error("Couldn’t export the chat. Try again.");
  };

  const toggleArchive = async () => {
    if (await settings.savePreference({ archived: !preference?.archived })) setOptions(false);
    else toast.error(preference?.archived ? "Couldn’t unarchive the chat." : "Couldn’t archive the chat.");
  };

  return (
    <ol
      id="rightpart-menu"
      ref={optionRef}
      className="absolute z-20 top-12 right-0 gap-1 flex flex-col bg-[color-mix(in_srgb,var(--color-bgpri)_100%,var(--color-borderhl)_40%)] max-w-fit p-1 whitespace-nowrap line-clamp-1 rounded-lg border border-borderhl/40 font-medium"
    >
      {[
        { name: "Video Call", icon: Video, mobileOnly: true, disabled: true },
        { name: "Search", icon: Search, mobileOnly: true, onclick: () => open("search") },
        { name: "Contact info", icon: Info, onclick: () => open("summary") },
        ...(canSave ? [{ name: "Save contact", icon: UserPlus, onclick: () => open("save") }] : []),
        {
          name: "Select messages",
          icon: SquareCheck,
          onclick: () => {
            dispatch(setSelectedFor(true));
            setOptions(false);
          },
        },
        { name: "Disappearing messages", icon: ClockFading, onclick: () => open("timer") },
        { name: "Chat theme", icon: Palette, onclick: () => open("theme") },
        { name: preference?.archived ? "Unarchive chat" : "Archive chat", icon: preference?.archived ? ArchiveRestore : Archive, onclick: toggleArchive, disabled: settings.savingPreference },
        { name: preference?.favorite ? "Remove from favorites" : "Add to favorites", icon: Heart, onclick: toggleFavorite, disabled: settings.savingPreference },
        { name: preference?.list ? "Edit chat list" : "Add to list", icon: BookCopy, onclick: () => open("list") },
        { name: settings.exporting ? "Exporting chat…" : "Export chat", icon: Download, onclick: exportChat, disabled: settings.exporting },
        { name: "Clear chat", icon: CircleMinus, onclick: () => open("clear") },
        { name: "Delete conversation", icon: Trash, onclick: () => open("delete") },
        {
          name: "Close chat",
          icon: CircleX,
          onclick: () => {
            dispatch(clearSelectedContact());
            dispatch(
              updateMainLayout({
                sidebar: false,
                leftpart: true,
                rightpart: false,
              }),
            );
            router.replace("/");
            setOptions(false);
          },
        },
      ].map((item) => (
        <li key={item.name} className={item.mobileOnly ? "min-[480px]:hidden" : undefined}>
          <button type="button" onClick={item.onclick} disabled={item.disabled} className="flex w-full items-center gap-2 rounded-lg p-2 text-left text-sm transition-colors enabled:hover:bg-borderhl/30 enabled:active:bg-borderhl/30 disabled:opacity-50">
            <item.icon size={16} aria-hidden />
            {item.name}
          </button>
        </li>
      ))}
    </ol>
  );
}
