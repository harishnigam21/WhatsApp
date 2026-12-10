import {
  Contact as Ctype,
  setSelectedContactLoading,
} from "@/redux/slices/ChatSlice";
import { useAppDispatch, useAppSelector } from "@/redux/Store";
import { ArrowLeft, RefreshCcw, Search } from "lucide-react";
import Image from "next/image";
import { useRouter } from "next/navigation";
import { IoKeypad } from "react-icons/io5";
import { MdGroupAdd, MdGroups, MdPersonAddAlt1 } from "react-icons/md";
import ContactList from "./ContactList";
import toast from "react-hot-toast";
import { phoneFromSearch, useContactSearch } from "@/hooks/useContactSearch";
import PhoneLookup from "@/components/contact/PhoneLookup";
import { useRef } from "react";
import { useUnFocus } from "@/hooks/useUnFocus";

export default function Contact({
  showContact,
  setShowContact,
  searchFocus,
  setSearcFocus,
}: {
  showContact: boolean;
  setShowContact: React.Dispatch<React.SetStateAction<boolean>>;
  searchFocus: boolean;
  setSearcFocus: React.Dispatch<React.SetStateAction<boolean>>;
}) {
  const { Contacts } = useAppSelector((store) => store.chat);
  const { search, setSearch, filteredContacts } =
    useContactSearch<Ctype>(Contacts);
  const user = useAppSelector((store) => store.user.userInfo);
  const phone = phoneFromSearch(search, user?.phoneCode);
  const showLookup = showContact && phone;
  const dispatch = useAppDispatch();
  const router = useRouter();
  const sectionRef = useRef<HTMLDivElement>(null);
  useUnFocus(["contactGoBack", "ContactForm"], setShowContact, sectionRef);

  return (
    <article
      ref={sectionRef}
      inert={!showContact}
      className="absolute inset-0 flex flex-col gap-2 overflow-hidden whitespace-nowrap bg-[color-mix(in_srgb,var(--color-bgpri)_100%,var(--color-borderhl)_30%)]"
    >
      <div className="flex flex-col gap-2 sticky top-0 p-3">
        {/* heading */}
        <div className="flex flex-nowrap justify-between gap-2 items-center">
          <div className="flex flex-nowrap gap-3 items-center">
            <button
              type="button"
              id="contactGoBack"
              aria-label="Back to chats"
              className="rounded-full p-2 transition-colors hover:bg-bgsec active:bg-bgsec"
              onClick={() => setShowContact(false)}
            >
              <ArrowLeft size={20} />
            </button>
            <p className="mb-1">New Chat</p>
          </div>
          <IoKeypad className="size-6" />
        </div>
        {/* search */}
        <div
          className={`w-full my-2 mt-4 self-center bg-bgsec rounded-full flex flex-nowrap items-center py-1 px-3 gap-2 ${searchFocus && "border border-pri"}`}
        >
          <Search strokeWidth={1} size={16} />
          <input
            value={search}
            type="search"
            name="searchContacts"
            id="searchContacts"
            placeholder="Search name, number"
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
      </div>
      <div className="flex flex-col gap-2 pl-2 overflow-y-auto overflow-x-hidden scrollbar-thin scrollbar-thumb-borderhl">
        {showLookup && <PhoneLookup key={phone} phone={phone} allowDelete onOpen={() => {
          setSearch("");
          setShowContact(false);
        }} />}
        {/* new peoples */}
        <div className="flex flex-col">
          {[
            {
              icon: MdGroupAdd,
              name: "New Group",
              onClick: () => {
                toast.dismiss();
                toast.error("Coming Soon - We are working on Group Feature !");
              },
            },
            {
              icon: MdPersonAddAlt1,
              name: "New Contact",
              onClick: () => {
                router.push("/contact");
              },
            },
            {
              icon: MdGroups,
              name: "New Community",
              onClick: () => {
                toast.dismiss();
                toast.error(
                  "Coming Soon - We are working on Community Feature !",
                );
              },
            },
          ].map((item, i) => (
            <div
              key={`contactpanel/new/list/${i}`}
              onClick={item.onClick}
              className="flex p-3 gap-4 rounded-xl items-center cursor-pointer hover:bg-bgsec active:bg-bgsec transition-all"
            >
              <div className="rounded-full p-2 min-h-11 min-w-11 aspect-square bg-pri text-on-pri">
                <item.icon className="size-full" />
              </div>
              <p>{item.name}</p>
            </div>
          ))}
        </div>
        {/* your self */}
        <div
          className="flex p-3 gap-4 rounded-xl items-center cursor-pointer hover:bg-bgsec active:bg-bgsec transition-all"
          onClick={() => {
            dispatch(setSelectedContactLoading(true));
            router.push(`/c=${user?._id}`);
            setShowContact(false);
          }}
        >
          <div className="rounded-full overflow-hidden min-h-11 min-w-11 aspect-square bg-pri text-on-pri">
            {user?.pic ? (
              <Image
                loading="eager"
                src={user.pic}
                width={10}
                height={10}
                alt="user pic"
                className="size-full object-cover object-center"
              />
            ) : (
              <div className="size-full p-1 flex items-center justify-center uppercase font-bold">
                {user?.name.slice(0, 2)}
              </div>
            )}
          </div>
          <div className="flex flex-col justify-between">
            <p className="">
              {user?.phoneCode} {user?.phone} (you)
            </p>
            <p className="text-txpri/70 text-sm">Message yourself</p>
          </div>
        </div>
        <div className="flex items-center w-full sticky top-0 bg-[color-mix(in_srgb,var(--color-bgpri)_100%,var(--color-borderhl)_30%)] min-h-5">
          <hr className="border border-borderhl/40 w-full" />
          <div className="flex flex-nowrap gap-2 items-center absolute right-3 whitespace-nowrap bg-[color-mix(in_srgb,var(--color-bgpri)_100%,var(--color-borderhl)_30%)]">
            <div className="cursor-pointer" title="Refresh Contacts">
              <RefreshCcw color="blue" size={14} />
            </div>
            <small>{`${Contacts.length} contacts`}</small>
          </div>
        </div>
        {/* other contacts */}
        {filteredContacts.filter((item) => !showLookup || item.fullPhone !== phone).map((item) => (
          <ContactList
            key={item.fullPhone}
            item={item}
            setShowContact={setShowContact}
          />
        ))}
      </div>
    </article>
  );
}
