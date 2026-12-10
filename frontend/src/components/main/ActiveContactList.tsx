import {
  ActiveContact,
  setSelectedContactLoading,
} from "@/redux/slices/ChatSlice";
import { User } from "@/redux/slices/UserSlice";
import { shortTimestamp } from "@/utils/dateFormats";
import { Check, CheckCheck, ChevronDown, Paperclip, Pin } from "lucide-react";
import Image from "next/image";
import { useRouter } from "next/navigation";
import { memo, useCallback, useState } from "react";
import ActiveContactListMenu from "./ActiveContactListMenu";
import ChatActionDialog, { type ChatAction } from "./ChatActionDialog";
import { useAppDispatch, useAppSelector } from "@/redux/Store";
import { validatePhoneNumber } from "@/utils/validatePhoneNumber";

function ActiveContactList({
  item,
  user,
  archived,
  selected,
  onSelect,
}: {
  item: ActiveContact;
  user: User | null;
  archived: boolean;
  selected?: boolean;
  onSelect?: () => void;
}) {
  const router = useRouter();
  const dispatch = useAppDispatch();
  const [options, setOptions] = useState<boolean>(false);
  const [action, setAction] = useState<ChatAction | null>(null);
  const saved = useAppSelector((store) => store.chat.Contacts.some((contact) => contact.fullPhone === item.fullPhone));
  const selectedContactID = useAppSelector(
    (store) => store.chat.selectedContact?._id,
  );
  const preference = useAppSelector((store) => store.chat.preferences?.[item._id]);
  const menuTriggerId = `chat-options-${item._id}`;
  const isSelected = selectedContactID === item._id;

  const isOwnMessage = item.lastMessage.sender_id === user?._id;

  const hasAttachments = (item.lastMessage.attachments?.length ?? 0) > 0;

  const isUnread = item.unread > 0 || preference?.markedUnread;

  const handleClick = useCallback(() => {
    if (onSelect) {
      onSelect();
      return;
    }
    dispatch(setSelectedContactLoading(true));
    router.push(`/c=${item._id}`);
  }, [dispatch, router, item._id, onSelect]);

  const handleContextMenu = useCallback(
    (e: React.MouseEvent<HTMLDivElement>) => {
      e.preventDefault();
      e.stopPropagation();
      if (!onSelect) setOptions((prev) => !prev);
    },
    [onSelect],
  );

  const handleOptionsClick = useCallback(
    (e: React.MouseEvent<HTMLButtonElement>) => {
      e.stopPropagation();
      setOptions((prev) => !prev);
    },
    [],
  );

  return (
    <div
      className="px-2 w-full"
      onClick={handleClick}
      onContextMenu={handleContextMenu}
    >
      <div
        className={`group flex cursor-pointer gap-3 rounded-xl px-2.5 py-3 transition-colors ${(options && !onSelect) || selected || isSelected ? "bg-chat-selection" : "hover:bg-bgsec active:bg-bgsec"}`}
      >
        {onSelect && <input type="checkbox" checked={selected ?? false} aria-label={`Select chat with ${item.name}`} className="size-4 shrink-0 self-center accent-pri" onClick={(event) => event.stopPropagation()} onChange={onSelect} />}
        <div className="min-w-12 min-h-12 max-w-12 max-h-12 flex justify-center items-center rounded-full self-center border overflow-hidden">
          {item?.pic ? (
            <Image
              loading="eager"
              src={item.pic}
              width={48}
              height={48}
              alt="user pic"
              className="size-full object-cover object-center aspect-square"
            />
          ) : (
            <div className="size-full p-1 flex items-center justify-center uppercase font-bold">
              {validatePhoneNumber(item.name)
                ? item.name.slice(-2)
                : item.name.slice(0, 2)}
            </div>
          )}
        </div>
        <div className="flex flex-col justify-center grow">
          <p className="break-all line-clamp-1">{item.name}</p>
          <div className="flex flex-nowrap items-center gap-1">
            {isOwnMessage && !item.lastMessage.deletedFor && (
              <div>
                {item.lastMessage.seen == "unseen" ? (
                  <Check size={14} className="mt-1 text-txsec" />
                ) : item.lastMessage.seen == "seen" ? (
                  <CheckCheck size={14} className="mt-1 text-read-receipt" />
                ) : (
                  <CheckCheck size={14} className="mt-1 text-txsec" />
                )}
              </div>
            )}
            <small className="text-txsec break-all line-clamp-1 flex items-center min-w-0">
              {hasAttachments ? (
                <div className="mt-1 pr-1 flex flex-nowrap items-center gap-1">
                  <Paperclip size={16} />
                  <span>Attachments</span>
                </div>
              ) : (
                <span className="line-clamp-1 break-all">
                  {item.lastMessage.content}
                </span>
              )}
            </small>
          </div>
        </div>
        <div className="flex flex-col gap-1">
          <small
            className={`${isUnread ? "text-pri" : "text-txpri/75"} whitespace-nowrap`}
          >
            {shortTimestamp(item.lastMessage.createdAt)}
          </small>
          <div className="flex items-center self-end gap-2">
            {preference?.pinned && <Pin size={13} className="text-txsec" aria-label="Pinned" />}
            {item.unread > 0 && (
              <div className="size-5 rounded-full flex justify-center items-center p-1 bg-pri font-bold text-on-pri">
                <small>{item.unread}</small>
              </div>
            )}
            {item.unread === 0 && preference?.markedUnread && <span className="size-2.5 rounded-full bg-pri"><span className="sr-only">Marked unread</span></span>}
            {!onSelect && <div className="relative flex items-center">
              <button
                id={menuTriggerId}
                type="button"
                aria-label={`Chat options for ${item.name}`}
                aria-expanded={options}
                className="rounded-full p-1 text-txsec hover:bg-borderhl/30 pointer-fine:opacity-0 pointer-fine:group-hover:opacity-100 focus-visible:opacity-100 aria-expanded:opacity-100"
                onClick={handleOptionsClick}
              >
                <ChevronDown size={16} aria-hidden />
              </button>
              {options && (
                <ActiveContactListMenu
                  contactId={item._id}
                  contactName={item.name}
                  archived={archived}
                  triggerId={menuTriggerId}
                  setOptions={setOptions}
                  canSave={!saved && !item.saved && item._id !== user?._id && Boolean(item.fullPhone)}
                  onAction={(next) => {
                    setOptions(false);
                    setAction(next);
                  }}
                />
              )}
            </div>}
          </div>
        </div>
      </div>
      {action && <ChatActionDialog action={action} contactId={item._id} label={action === "save" ? item.fullPhone : item.name} onClose={() => setAction(null)} />}
    </div>
  );
}
export default memo(ActiveContactList);
