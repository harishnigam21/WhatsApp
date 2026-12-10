import {
  Archive,
  ArrowLeft,
  EllipsisVertical,
  Heart,
  LockKeyhole,
  PanelLeftOpen,
  Pin,
  Search,
} from "lucide-react";
import ActiveContactList from "./ActiveContactList";
import { BiSolidCommentAdd } from "react-icons/bi";
import LeftPartMenu from "./LeftPartMenu";
import { useMemo, useState } from "react";
import { useAppDispatch, useAppSelector } from "@/redux/Store";
import { phoneFromSearch, useContactSearch } from "@/hooks/useContactSearch";
import PhoneLookup from "@/components/contact/PhoneLookup";
import { updateChatPreference, type ActiveContact as AContact, type ChatPreference } from "@/redux/slices/ChatSlice";
import useApi from "@/hooks/useApi";
import { useEndChatSession } from "@/hooks/useEndChatSession";
import GlobalStarredMessages from "./GlobalStarredMessages";
import toast from "react-hot-toast";

export default function ActiveContact({
  searchVisible,
  options,
  setOptions,
  setShowContact,
  searchFocus,
  setSearcFocus,
  sidebarpop,
  setSidebarPop,
  mainLayout,
}: {
  searchVisible: boolean;
  options: boolean;
  setOptions: React.Dispatch<React.SetStateAction<boolean>>;
  setShowContact: React.Dispatch<React.SetStateAction<boolean>>;
  searchFocus: boolean;
  setSearcFocus: React.Dispatch<React.SetStateAction<boolean>>;
  sidebarpop: boolean;
  setSidebarPop: React.Dispatch<React.SetStateAction<boolean>>;
  mainLayout: {
    sidebar: boolean;
    leftpart: boolean;
    rightpart: boolean;
  };
}) {
  const [filterSelected, setFilterSelected] = useState("all");
  const [archiveOpen, setArchiveOpen] = useState(false);
  const [starredOpen, setStarredOpen] = useState(false);
  const [selection, setSelection] = useState<Set<string> | null>(null);
  const [applying, setApplying] = useState(false);
  const dispatch = useAppDispatch();
  const { sendRequest: saveChat } = useApi<ChatPreference>();
  const { sendRequest: markAll } = useApi<ChatPreference[]>();
  const { endSession, ending } = useEndChatSession();
  const { activeContacts, preferences } = useAppSelector((store) => store.chat);
  const sortedContacts = useMemo(() => {
    const messageTime = ({ lastMessage }: AContact) => new Date(lastMessage.createdAt).getTime() || 0;
    return [...activeContacts].sort((a, b) => messageTime(b) - messageTime(a));
  }, [activeContacts]);
  const { search, setSearch, filteredContacts } =
    useContactSearch<AContact>(sortedContacts);
  const user = useAppSelector((store) => store.user.userInfo);
  const phone = phoneFromSearch(search, user?.phoneCode);
  const listNames = [...new Set(Object.values(preferences ?? {}).map(({ list }) => list).filter(Boolean))];
  const archivedChats = activeContacts.filter(({ _id }) => preferences?.[_id]?.archived);
  const archivedUnread = archivedChats.reduce((count, item) => count + item.unread, 0);
  const archivedMarkedUnread = archivedChats.some(({ _id }) => preferences?.[_id]?.markedUnread);
  const mainChats = activeContacts.filter(({ _id }) => !preferences?.[_id]?.archived && !preferences?.[_id]?.restricted);
  const hasFavorites = mainChats.some(({ _id }) => preferences?.[_id]?.favorite);
  const hasPinned = mainChats.some(({ _id }) => preferences?.[_id]?.pinned);
  const filter = (!hasFavorites && filterSelected === "favorites") || (!hasPinned && filterSelected === "pinned") ? "all" : filterSelected;
  const showLookup = searchVisible && !archiveOpen && !selection && phone;
  const openArchive = (open: boolean) => {
    setSearch("");
    setSelection(null);
    setArchiveOpen(open);
  };
  const shownContacts = (search.trim() ? filteredContacts : sortedContacts).filter((item) => {
    if (showLookup && item.fullPhone === phone) return false;
    const archived = Boolean(preferences?.[item._id]?.archived);
    if (archiveOpen || archived) return archiveOpen && archived;
    if (filter === "restricted") return preferences?.[item._id]?.restricted;
    if (preferences?.[item._id]?.restricted) return false;
    if (filter === "unread") return item.unread > 0 || preferences?.[item._id]?.markedUnread;
    if (filter === "favorites") return preferences?.[item._id]?.favorite;
    if (filter === "pinned") return preferences?.[item._id]?.pinned;
    if (filter.startsWith("list:")) return preferences?.[item._id]?.list === filter.slice(5);
    return filter === "all";
  });
  const showSections = !archiveOpen && filter === "all";
  const pinnedChats = showSections ? shownContacts.filter(({ _id }) => preferences?.[_id]?.pinned) : [];
  const favoriteChats = showSections ? shownContacts.filter(({ _id }) => preferences?.[_id]?.favorite && !preferences?.[_id]?.pinned) : [];
  const otherChats = showSections ? shownContacts.filter(({ _id }) => !preferences?.[_id]?.favorite && !preferences?.[_id]?.pinned) : shownContacts;

  const markAllUnread = async () => {
    setOptions(false);
    setApplying(true);
    try {
      const response = await markAll("api/chat/preferences/mark-all-unread", "PATCH");
      if (!response.success || !Array.isArray(response.data)) {
        toast.error("Couldn't mark chats as unread.");
        return;
      }
      response.data.forEach((preference) => dispatch(updateChatPreference(preference)));
      if (response.data.length) toast.success("Chats marked as unread");
      else toast("No chats needed an unread marker.");
    } finally {
      setApplying(false);
    }
  };

  const applySelection = async (changes: Pick<ChatPreference, "archived" | "markedUnread">) => {
    if (!selection?.size || applying) return;
    const ids = [...selection];
    setApplying(true);
    try {
      const results = await Promise.all(ids.map(async (id) => {
        const response = await saveChat(`api/chat/${id}/preferences`, "PATCH", changes);
        if (!response.success || !response.data) return id;
        dispatch(updateChatPreference(response.data));
        return null;
      }));
      const failed = results.filter((id): id is string => id !== null);
      setSelection(failed.length ? new Set(failed) : null);
      if (failed.length) toast.error("Some chats couldn't be updated.");
    } finally {
      setApplying(false);
    }
  };

  const renderChat = (item: AContact) => (
    <ActiveContactList
      key={item._id}
      item={item}
      user={user}
      archived={archiveOpen}
      selected={selection?.has(item._id)}
      onSelect={selection === null ? undefined : () => setSelection((current) => {
        if (!current || applying) return current;
        const next = new Set(current);
        if (!next.delete(item._id)) next.add(item._id);
        return next;
      })}
    />
  );

  if (starredOpen) return <GlobalStarredMessages onBack={() => setStarredOpen(false)} />;
  return (
    <article className="flex flex-col absolute top-0 left-0 w-full h-full z-10 bg-chat-list">
      {/* heading */}
      <div className="flex justify-between items-center py-3 px-5">
        <div className="flex flex-nowrap items-center gap-4">
          {mainLayout.leftpart && !mainLayout.sidebar && !sidebarpop && (
            <div
              id="sidebarbtn"
              title="open sidebar"
              className="-ml-2 cursor-pointer"
              onClick={() => {
                setSidebarPop(true);
              }}
            >
              <PanelLeftOpen />
            </div>
          )}
          {archiveOpen && (
            <button type="button" onClick={() => openArchive(false)} aria-label="Back to chats" className="rounded-full p-2 hover:bg-bgsec">
              <ArrowLeft size={20} aria-hidden />
            </button>
          )}
          <h3 className="text-[21px] font-bold text-txpri/95">
            {archiveOpen ? "Archived chats" : process.env.NEXT_PUBLIC_PROJECT_NAME}
          </h3>
        </div>
        <div className="flex flex-nowrap items-center gap-2">
          <div className="relative">
            <button
              type="button"
              id="leftellipsis"
              aria-label="Chat list menu"
              aria-expanded={options}
              onClick={() => {
                setOptions((prev) => !prev);
              }}
              className="hover:bg-borderhl/30 active:bg-borderhl/30 rounded-full p-2.5 cursor-pointer"
            >
              <EllipsisVertical size={20} strokeWidth={3} className="" />
            </button>
            {options && <LeftPartMenu
              setOptions={setOptions}
              onStarred={() => { setStarredOpen(true); setOptions(false); }}
              onSelect={() => { setSelection(new Set()); setOptions(false); }}
              onMarkUnread={() => void markAllUnread()}
              onEndSession={(mode) => void endSession(mode).then((success) => {
                if (!success) toast.error("Couldn't end this session. Try again.");
              })}
              busy={applying || ending}
            />}
          </div>
          <div
            className="p-2 cursor-pointer bg-pri rounded-full"
            onClick={() => setShowContact((prev) => !prev)}
          >
            <BiSolidCommentAdd color="black" className="size-6 rotate-x-180" />
          </div>
        </div>
      </div>
      {/* search and filter`` */}
      <div className="px-5 w-full flex flex-col mb-2">
        {/* search bar`` */}
        <div
          className={`w-full bg-bgsec rounded-full flex flex-nowrap items-center py-1 px-3 gap-2 ${searchFocus && "border border-pri"}`}
        >
          <Search strokeWidth={1} size={16} />
          <input
            value={search}
            type="search"
            name="searchActiveContact"
            id="searchActiveContact"
            aria-label={archiveOpen ? "Search archived chats" : "Search chats"}
            placeholder={archiveOpen ? "Search archived chats" : "Search or start a new chat"}
            className="w-full py-1.5 text-sm outline-none focus:outline-none place-content-center"
            onFocus={() => {
              setSearcFocus(true);
            }}
            onBlur={() => {
              setSearcFocus(false);
            }}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
        {/* filter button`` */}
        {!archiveOpen && <div className="flex flex-nowrap items-center mt-3 gap-2 overflow-x-auto scrollbar-none">
          {[
            { name: "All", key: "all" },
            { name: "Unread", key: "unread" },
            ...(hasFavorites ? [{ name: "Favorites", key: "favorites" }] : []),
            ...(hasPinned ? [{ name: "Pinned", key: "pinned" }] : []),
            ...(Object.values(preferences ?? {}).some(({ restricted }) => restricted) ? [{ name: "Restricted", key: "restricted" }] : []),
            ...listNames.map((name) => ({ name, key: `list:${name}` })),
          ].map((item) => (
            <button
              key={item.key}
              type="button"
              aria-pressed={filter === item.key}
              className={`${item.key === filter ? "bg-pri/20" : "hover:bg-bgsec active:bg-bgsec"} bg-bgsec/50 text-txpri/75 rounded-full py-1 px-3 border border-borderhl/40 text-sm font-medium cursor-pointer transition-all`}
              onClick={() => {
                setFilterSelected(item.key);
                setSelection(null);
              }}
            >
              {item.name}
            </button>
          ))}
        </div>}
      </div>
      {selection && (
        <div className="flex flex-wrap items-center gap-2 px-5 py-3 text-sm">
          <span className="mr-auto font-semibold">{selection.size} selected</span>
          <button type="button" disabled={!selection.size || applying} onClick={() => void applySelection({ archived: !archiveOpen })} className="rounded-lg bg-bgsec px-2.5 py-1.5 text-pri disabled:opacity-50">{archiveOpen ? "Unarchive" : "Archive"}</button>
          <button type="button" disabled={!selection.size || applying} onClick={() => void applySelection({ markedUnread: true })} className="rounded-lg bg-bgsec px-2.5 py-1.5 text-pri disabled:opacity-50">Mark unread</button>
          <button type="button" disabled={applying} onClick={() => setSelection(null)} className="rounded-lg px-2 py-1.5 text-txsec">Done</button>
        </div>
      )}
      {/*Achive && chatting users */}
      <div className="w-full h-full flex flex-col overflow-y-auto scrollbar-thin scrollbar-thumb-borderhl">
        {showLookup && <PhoneLookup key={phone} phone={phone} onOpen={() => setSearch("")} />}
        {!archiveOpen && archivedChats.length > 0 && (
          <div className="my-3 w-full px-2 text-txpri/75">
            <button type="button" onClick={() => openArchive(true)} className="flex w-full items-center gap-4 rounded-xl px-6 py-3 text-left hover:bg-bgsec active:bg-bgsec">
              <Archive size={20} aria-hidden />
              <span className="flex-1 font-medium">Archived</span>
              {archivedUnread > 0 && (
                <span className="rounded-full bg-pri/15 px-2 py-0.5 text-xs font-semibold text-pri">
                  {archivedUnread}<span className="sr-only"> unread messages</span>
                </span>
              )}
              {!archivedUnread && archivedMarkedUnread && <span className="size-2 rounded-full bg-pri"><span className="sr-only">Unread chats</span></span>}
            </button>
          </div>
        )}
        {archiveOpen && <p className="px-5 py-4 text-sm text-txsec">Chats stay archived when new messages arrive.</p>}
        {shownContacts.length > 0 ? (
          <>
            {pinnedChats.length > 0 && <section aria-label="Pinned chats"><h4 className="flex items-center gap-2 px-5 pt-4 pb-1 text-xs font-semibold text-txsec"><Pin size={14} aria-hidden /> Pinned</h4>{pinnedChats.map(renderChat)}</section>}
            {favoriteChats.length > 0 && <section aria-label="Favorite chats"><h4 className="flex items-center gap-2 px-5 pt-4 pb-1 text-xs font-semibold text-txsec"><Heart size={14} aria-hidden /> Favorites</h4>{favoriteChats.map(renderChat)}</section>}
            {(pinnedChats.length > 0 || favoriteChats.length > 0) && otherChats.length > 0 && <h4 className="px-5 pt-4 pb-1 text-xs font-semibold text-txsec">Other chats</h4>}
            {otherChats.map(renderChat)}
          </>
        ) : !showLookup && (
          <div className="grow w-full h-full flex items-center justify-center text-txpri/70">
            {archiveOpen ? (search.trim() ? "No archived chats match your search." : "No archived chats yet.") : "No chats"}
          </div>
        )}
      </div>
      <hr className="self-center border w-full border-borderhl/40 my-2" />
      <div className="flex flex-wrap items-center text-center text-xs gap-1 pb-2 px-2 justify-center">
        <span>
          <LockKeyhole size={10} />
        </span>
        <span>
          Your personal messages are{" "}
          <span className="text-pri font-medium cursor-pointer">
            end-to-end encrypted
          </span>
        </span>
      </div>
    </article>
  );
}
