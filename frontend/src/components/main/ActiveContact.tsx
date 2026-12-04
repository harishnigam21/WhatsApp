import {
  Archive,
  ArrowLeft,
  EllipsisVertical,
  LockKeyhole,
  PanelLeftOpen,
  Plus,
  Search,
} from "lucide-react";
import ActiveContactList from "./ActiveContactList";
import { BiSolidCommentAdd } from "react-icons/bi";
import LeftPartMenu from "./LeftPartMenu";
import { useMemo, useState } from "react";
import { useAppSelector } from "@/redux/Store";
import { useContactSearch } from "@/hooks/useContactSearch";
import { ActiveContact as AContact } from "@/redux/slices/ChatSlice";

export default function ActiveContact({
  options,
  setOptions,
  setShowContact,
  searchFocus,
  setSearcFocus,
  sidebarpop,
  setSidebarPop,
  mainLayout,
}: {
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
  const [filterSelected, setFiterSelected] = useState<string>("all");
  const [archiveOpen, setArchiveOpen] = useState(false);
  const { activeContacts, preferences } = useAppSelector((store) => store.chat);
  const sortedContacts = useMemo(() => {
    const messageTime = ({ lastMessage }: AContact) => new Date(lastMessage.createdAt).getTime() || 0;
    return [...activeContacts].sort((a, b) => messageTime(b) - messageTime(a));
  }, [activeContacts]);
  const { search, setSearch, filteredContacts } =
    useContactSearch<AContact>(sortedContacts);
  const user = useAppSelector((store) => store.user.userInfo);
  const listNames = [...new Set(Object.values(preferences ?? {}).map(({ list }) => list).filter(Boolean))];
  const archivedUnread = activeContacts.reduce((count, item) =>
    preferences?.[item._id]?.archived ? count + item.unread : count, 0);
  const openArchive = (open: boolean) => {
    setSearch("");
    setArchiveOpen(open);
  };
  const shownContacts = (search.trim() ? filteredContacts : sortedContacts).filter((item) => {
    const archived = Boolean(preferences?.[item._id]?.archived);
    if (archiveOpen || archived) return archiveOpen && archived;
    if (filterSelected === "restricted") return preferences?.[item._id]?.restricted;
    if (preferences?.[item._id]?.restricted) return false;
    if (filterSelected === "unread") return item.unread > 0;
    if (filterSelected === "favorites") return preferences?.[item._id]?.favorite;
    if (filterSelected.startsWith("list:")) return preferences?.[item._id]?.list === filterSelected.slice(5);
    return filterSelected === "all";
  });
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
            <div
              id="leftellipsis"
              onClick={() => {
                setOptions((prev) => !prev);
              }}
              className="hover:bg-borderhl/30 active:bg-borderhl/30 rounded-full p-2.5 cursor-pointer"
            >
              <EllipsisVertical size={20} strokeWidth={3} className="" />
            </div>
            {options && <LeftPartMenu setOptions={setOptions} />}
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
      <div className="px-5 w-full flex flex-col">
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
            { name: "Favorites", key: "favorites" },
            { name: "Groups", key: "Groups" },
            ...(Object.values(preferences ?? {}).some(({ restricted }) => restricted) ? [{ name: "Restricted", key: "restricted" }] : []),
            ...listNames.map((name) => ({ name, key: `list:${name}` })),
          ].map((item, i) => (
            <button
              key={`leftpart/filter/${i}`}
              className={`${item.key === filterSelected ? "bg-pri/20" : "hover:bg-bgsec active:bg-bgsec"} bg-bgsec/50 text-txpri/75 rounded-full py-1 px-3 border border-borderhl/40 text-sm font-medium cursor-pointer transition-all`}
              onClick={() => {
                setFiterSelected(item.key);
              }}
            >
              {item.name}
            </button>
          ))}
          <button
            className={` bg-bgsec/50 text-txpri/75 rounded-full p-1 border border-borderhl/40 text-sm font-medium cursor-pointer hover:bg-bgsec active:bg-bgsec transition-all`}
          >
            <Plus size={18} />
          </button>
        </div>}
      </div>
      {/*Achive && chatting users */}
      <div className="w-full h-full flex flex-col overflow-y-auto scrollbar-thin scrollbar-thumb-borderhl">
        {!archiveOpen && (
          <div className="my-3 w-full px-2 text-txpri/75">
            <button type="button" onClick={() => openArchive(true)} className="flex w-full items-center gap-4 rounded-xl px-6 py-3 text-left hover:bg-bgsec active:bg-bgsec">
              <Archive size={20} aria-hidden />
              <span className="flex-1 font-medium">Archived</span>
              {archivedUnread > 0 && (
                <span className="rounded-full bg-pri/15 px-2 py-0.5 text-xs font-semibold text-pri">
                  {archivedUnread}<span className="sr-only"> unread messages</span>
                </span>
              )}
            </button>
          </div>
        )}
        {archiveOpen && <p className="px-5 py-4 text-sm text-txsec">Chats stay archived when new messages arrive.</p>}
        {shownContacts.length > 0 ? (
          shownContacts.map((item) => (
            <ActiveContactList
              key={item._id}
              item={item}
              user={user}
              archived={archiveOpen}
            />
          ))
        ) : (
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
