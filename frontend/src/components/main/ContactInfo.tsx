import { useUnFocus } from "@/hooks/useUnFocus";
import useApi from "@/hooks/useApi";
import { useChatSettings } from "@/hooks/useChatSettings";
import { useChatManagement } from "@/hooks/useChatManagement";
import { ChatWallpaper, chatThemes } from "@/components/chat/ChatWallpaper";
import { prepareChatWallpaper, useChatWallpaper } from "@/hooks/useChatWallpaper";
import { useAppDispatch, useAppSelector } from "@/redux/Store";
import { updateChatTimer, type ChatPreference, type selectedContactType } from "@/redux/slices/ChatSlice";
import { Archive, ArchiveRestore, ArrowLeft, Ban, Bell, BookCopy, Check, ChevronRight, CircleMinus, ClockFading, Download, Flag, Heart, Palette, Pen, Pin, Search, Shield, Star, Trash, UserPlus, X } from "lucide-react";
import Image from "next/image";
import { useRef, useState, type ReactNode } from "react";
import { MdPermMedia } from "react-icons/md";
import ConversationAudioCallButton from "../call/ConversationAudioCallButton";
import ContactMessageLibrary, { type LibraryView } from "./ContactMessageLibrary";
import DeleteContactDialog from "../contact/DeleteContactDialog";

type View = ContactInfoView | "edit" | "block" | "report" | LibraryView;
export type ContactInfoView = "summary" | "search" | "theme" | "list" | "timer" | "save" | "clear" | "delete";
const timers = [[0, "Off"], [86_400, "24 hours"], [604_800, "7 days"], [7_776_000, "90 days"]] as const;

const fieldStyle = "mt-2 w-full rounded-xl border border-borderhl/40 bg-bgpri px-3 py-2.5 text-txpri outline-none focus:border-pri/70";
const primaryButton = "rounded-xl bg-pri px-4 py-2.5 text-sm font-semibold text-on-pri transition-colors hover:bg-pri/85";

function SettingsGroup({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section>
      <h3 className="mb-2 px-1 text-xs font-semibold tracking-wide text-txsec">{title}</h3>
      <div className="divide-y divide-borderhl/30 overflow-hidden rounded-2xl border border-borderhl/40 bg-bgsec">{children}</div>
    </section>
  );
}

function Row({ icon, children, detail, onClick, danger, disabled, checked }: {
  icon: ReactNode;
  children: ReactNode;
  detail?: ReactNode;
  onClick: () => void;
  danger?: boolean;
  disabled?: boolean;
  checked?: boolean;
}) {
  return (
    <button type="button" disabled={disabled} role={checked === undefined ? undefined : "switch"} aria-checked={checked} onClick={onClick} className={`group flex min-h-14 w-full items-center gap-3 px-3 py-2.5 text-left text-sm transition-colors focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-pri ${danger ? "text-danger hover:bg-red-400/10" : "text-txpri hover:bg-borderhl/20"}`}>
      <span className={`grid size-9 shrink-0 place-items-center rounded-xl ${danger ? "bg-red-400/12 text-danger" : "bg-pri/10 text-pri"}`}>{icon}</span>
      <span className="min-w-0 flex-1 whitespace-normal font-medium">{children}</span>
      {detail && <span className="max-w-26 truncate text-right text-xs text-txsec">{detail}</span>}
      {checked === undefined ? <ChevronRight aria-hidden size={16} className="shrink-0 text-txsec" /> : (
        <span aria-hidden className={`relative h-5 w-9 shrink-0 rounded-full transition-colors ${checked ? "bg-pri" : "bg-borderhl"}`}>
          <span className={`absolute top-0.5 left-0.5 size-4 rounded-full transition-transform ${checked ? "translate-x-4 bg-bgpri" : "bg-white"}`} />
        </span>
      )}
    </button>
  );
}

function ProfilePhotoPreview({ src, name }: { src: string; name: string }) {
  const [status, setStatus] = useState<"loading" | "loaded" | "error">("loading");
  return (
    <div className="relative aspect-square w-full max-w-sm overflow-hidden rounded-2xl">
      {status === "loading" && (
        <div role="status" className="absolute inset-0 rounded-2xl bg-borderhl/35 motion-safe:animate-pulse">
          <span className="sr-only">Loading profile photo</span>
        </div>
      )}
      {status === "error" ? (
        <p role="status" className="grid h-full place-items-center bg-bgsec px-4 text-center text-sm text-txsec">Couldn’t load the profile photo.</p>
      ) : (
        <Image
          src={src}
          fill
          sizes="(max-width: 416px) calc(100vw - 32px), 384px"
          alt={name}
          loading="eager"
          onLoad={() => setStatus("loaded")}
          onError={() => setStatus("error")}
          className={`object-contain ${status === "loading" ? "opacity-0" : ""}`}
        />
      )}
    </div>
  );
}

function ContactInfoContent({ contact, close, initialView }: {
  contact: selectedContactType;
  close: () => void;
  initialView?: ContactInfoView;
}) {
  const [view, setView] = useState<View>(initialView ?? "summary");
  const [viewPic, setViewPic] = useState(false);
  const [confirmDeleteContact, setConfirmDeleteContact] = useState(false);
  const preference = useAppSelector((state) => state.chat.preferences?.[contact._id]);
  const [input, setInput] = useState(initialView === "list" ? (preference?.list ?? "") : "");
  const [feedback, setFeedback] = useState("");
  const owner = useAppSelector((state) => state.user.userInfo?._id);
  const isSelf = owner === contact._id;
  const inContacts = useAppSelector((state) => state.chat.Contacts.some((item) => item.member && item._id === contact._id));
  const isSaved = contact.saved || inContacts;
  const wallpaper = useChatWallpaper(owner, contact._id);
  const [savingWallpaper, setSavingWallpaper] = useState(false);
  const dispatch = useAppDispatch();
  const timerRequest = useApi<{ seconds: number; updatedAt: string }>();
  const currentTimer = contact.disappearing?.seconds ?? 0;
  const settings = useChatSettings(contact._id, contact.name);
  const management = useChatManagement(contact._id);
  const actions = useApi();
  const api = `api/chat/${contact._id}`;
  const changeView = (next: View) => {
    setFeedback("");
    setView(next);
  };

  const savePreference: typeof settings.savePreference = async (changes) => {
    setFeedback("");
    const saved = await settings.savePreference(changes);
    if (!saved) setFeedback("Couldn?t save the chat setting. Try again.");
    return saved;
  };

  const updateWallpaper = async (file: File | null) => {
    setFeedback("");
    setSavingWallpaper(true);
    try {
      wallpaper.save(file ? await prepareChatWallpaper(file) : null);
    } catch (error) {
      setFeedback(error instanceof Error ? error.message : "Couldn’t update the wallpaper.");
    } finally {
      setSavingWallpaper(false);
    }
  };

  const selectTheme = async (theme: ChatPreference["theme"]) => {
    if (theme !== (preference?.theme ?? "default") && !(await savePreference({ theme }))) return;
    if (wallpaper.image) await updateWallpaper(null);
  };

  const saveName = async () => {
    if (!input.trim()) return;
    if (!await management.saveContact(input)) return setFeedback("Couldn’t save the contact name.");
    changeView("summary");
  };

  const exportChat = async () => {
    setFeedback("");
    if (!(await settings.exportChat())) setFeedback("Couldn't export the chat. Try again.");
  };

  const removeHistory = async (action: "clear" | "delete") => {
    if (!await management.removeHistory(action)) {
      return setFeedback(action === "clear" ? "Couldn’t clear the chat. Try again." : "Couldn’t delete the conversation. Try again.");
    }
    if (action === "delete") close();
    else changeView("summary");
  };

  const submitReport = async () => {
    const result = await actions.sendRequest(`${api}/report`, "POST", { reason: input.trim() });
    if (!result.success) return setFeedback("Couldn’t submit the report. Try again.");
    changeView("summary");
    setFeedback("Report submitted.");
  };

  const title: Record<View, string> = {
    summary: "Contact info", edit: "Edit contact", save: "Save contact", theme: "Chat theme", list: "Chat list",
    clear: "Clear chat", delete: "Delete conversation", media: "Media, links and docs", links: "Media, links and docs",
    block: preference?.blocked ? "Unblock contact" : "Block contact", report: "Report contact",
    docs: "Media, links and docs", starred: "Starred messages", pinned: "Pinned messages", search: "Search messages", timer: "Disappearing messages",
  };

  return (
    <>
      <header className="sticky top-0 z-20 flex items-center gap-3 border-b border-borderhl/40 bg-bgtri/95 px-4 py-3 text-txpri backdrop-blur">
        <button type="button" aria-label={view === "summary" ? "Close contact info" : "Back to contact info"} onClick={() => view === "summary" ? close() : changeView("summary")} className="rounded-full p-2 hover:bg-borderhl/40">
          {view === "summary" ? <X size={21} /> : <ArrowLeft size={21} />}
        </button>
        <h2 className="flex-1 font-medium">{title[view]}</h2>
        {view === "summary" && !isSelf && isSaved && contact.phone && (
          <button type="button" aria-label="Edit contact name" className="rounded-full p-2 hover:bg-borderhl/40" onClick={() => { setInput(contact.name); changeView("edit"); }}><Pen size={18} /></button>
        )}
      </header>
      {feedback && <p role={feedback === "Report submitted." ? "status" : "alert"} className={`mx-4 mt-3 rounded-xl border px-3 py-2 text-sm ${feedback === "Report submitted." ? "border-pri/20 bg-pri/10 text-pri" : "border-red-400/20 bg-red-400/10 text-danger"}`}>{feedback}</p>}
      {view === "summary" && (
        <div className="space-y-4 p-4">
          <div className="flex flex-col items-center gap-2 rounded-3xl border border-borderhl/40 bg-linear-to-b from-bgsec to-bgtri px-4 py-5">
            {contact.pic ? (
              <button type="button" onClick={() => setViewPic(true)} aria-label="View profile photo" className="relative size-24 overflow-hidden rounded-full ring-2 ring-pri/30 ring-offset-4 ring-offset-bgsec">
                <Image src={contact.pic} fill sizes="96px" alt="" className="object-cover" />
              </button>
            ) : <span className="grid size-24 place-items-center rounded-full border border-pri/25 bg-pri/15 text-3xl font-semibold text-txpri">{contact.name?.[0]}</span>}
            <h3 className="mt-2 max-w-full break-words text-center text-xl font-semibold text-txpri sm:text-2xl">{contact.name}</h3>
            <p className="text-sm tabular-nums text-txsec">{contact.phoneCode} {contact.phone}</p>
            {contact.bio && <p className="max-w-full break-words text-center text-sm text-txsec">{contact.bio}</p>}
            <div className="mt-3 flex flex-wrap items-center justify-center gap-2">
              {!isSelf && !isSaved && contact.phone && <button type="button" onClick={() => { setInput(""); changeView("save"); }} className="flex min-h-11 items-center gap-2 rounded-full border border-borderhl/50 bg-bgsec px-4 text-sm font-medium hover:bg-borderhl/35"><UserPlus size={17} aria-hidden /> Save contact</button>}
              {!preference?.blocked && <div className="rounded-full border border-borderhl/50 bg-bgsec text-pri"><ConversationAudioCallButton receiverId={contact._id} /></div>}
              <button type="button" onClick={() => changeView("search")} className="flex min-h-11 items-center gap-2 rounded-full border border-borderhl/50 bg-bgsec px-4 text-sm font-medium text-txpri transition-colors hover:bg-borderhl/35"><Search size={17} /> Search</button>
            </div>
          </div>
          <SettingsGroup title="Shared content">
            <Row icon={<MdPermMedia size={19} />} onClick={() => changeView("media")}>Media, links and docs</Row>
            <Row icon={<Star size={19} />} onClick={() => changeView("starred")}>Starred messages</Row>
            <Row icon={<Pin size={19} />} onClick={() => changeView("pinned")}>Pinned messages</Row>
          </SettingsGroup>
          <SettingsGroup title="Chat settings">
            <Row icon={<Bell size={19} />} checked={preference?.muted ?? false} disabled={settings.savingPreference} onClick={() => void savePreference({ muted: !preference?.muted })}>Mute notifications</Row>
            <Row icon={<Shield size={19} />} detail={preference?.restricted ? "In Restricted" : "Off"} disabled={settings.savingPreference} onClick={() => void savePreference({ restricted: !preference?.restricted })}>{preference?.restricted ? "Unrestrict chat" : "Restrict chat"}</Row>
            <Row icon={<Palette size={19} />} onClick={() => changeView("theme")}>Chat theme</Row>
            <Row icon={<ClockFading size={19} />} detail={timers.find(([seconds]) => seconds === currentTimer)?.[1]} onClick={() => changeView("timer")}>Disappearing messages</Row>
            <Row icon={<Heart size={19} />} disabled={settings.savingPreference} onClick={() => void savePreference({ favorite: !preference?.favorite })}>{preference?.favorite ? "Remove from favorites" : "Add to favorites"}</Row>
            <Row icon={<BookCopy size={19} />} detail={preference?.list || undefined} onClick={() => { setInput(preference?.list ?? ""); changeView("list"); }}>Chat list</Row>
          </SettingsGroup>
          <SettingsGroup title="Chat management">
            {!isSelf && isSaved && <Row icon={<Trash size={19} />} danger onClick={() => setConfirmDeleteContact(true)}>Delete contact</Row>}
            <Row icon={preference?.archived ? <ArchiveRestore size={19} /> : <Archive size={19} />} disabled={settings.savingPreference} onClick={() => void savePreference({ archived: !preference?.archived })}>{preference?.archived ? "Unarchive chat" : "Archive chat"}</Row>
            <Row icon={<Download size={19} />} disabled={settings.exporting} onClick={() => void exportChat()}>{settings.exporting ? "Exporting chat…" : "Export chat"}</Row>
            {!isSelf && (
              <>
                <Row icon={<Ban size={19} />} danger onClick={() => changeView("block")}>{preference?.blocked ? "Unblock contact" : "Block contact"}</Row>
                <Row icon={<Flag size={19} />} danger onClick={() => { setInput(""); changeView("report"); }}>Report contact</Row>
              </>
            )}
            <Row icon={<CircleMinus size={19} />} danger onClick={() => changeView("clear")}>Clear chat</Row>
            <Row icon={<Trash size={19} />} danger onClick={() => changeView("delete")}>Delete conversation</Row>
          </SettingsGroup>
        </div>
      )}
      {confirmDeleteContact && <DeleteContactDialog phone={`${contact.phoneCode}${contact.phone}`} name={contact.name} onClose={() => setConfirmDeleteContact(false)} />}
      {(view === "media" || view === "links" || view === "docs" || view === "starred" || view === "pinned" || view === "search") && (
        <ContactMessageLibrary contactId={contact._id} view={view} setView={changeView} />
      )}
      {(view === "edit" || view === "save" || view === "list") && (
        <form className="space-y-3 p-4" onSubmit={(event) => {
          event.preventDefault();
          if (view !== "list") void saveName();
          else void savePreference({ list: input }).then((saved) => { if (saved) changeView("summary"); });
        }}>
          {view === "save" && <p className="text-sm tabular-nums text-txsec">{contact.phoneCode}{contact.phone}</p>}
          <label className="block text-sm">{view !== "list" ? "Contact name" : "List name"}
            <input value={input} required={view !== "list"} maxLength={view !== "list" ? 80 : 32} onChange={(event) => setInput(event.target.value)} className={fieldStyle} />
          </label>
          {view === "list" && <p className="text-xs text-txpri/70">Clear the name to remove this chat from the list.</p>}
          <button type="submit" disabled={settings.savingPreference || management.busy} className={primaryButton}>Save</button>
        </form>
      )}
      {view === "theme" && (
        <div className="space-y-5 p-4">
          <div className="grid grid-cols-3 gap-2">
            {chatThemes.map(({ id, label }) => {
              const active = !wallpaper.image && (preference?.theme ?? "default") === id;
              return (
                <button type="button" key={id} aria-pressed={active} disabled={settings.savingPreference || savingWallpaper} onClick={() => void selectTheme(id)} className={`overflow-hidden rounded-xl border bg-bgsec text-left text-xs font-medium hover:border-pri/60 focus-visible:outline-2 focus-visible:outline-pri ${active ? "border-pri" : "border-borderhl/50"}`}>
                  <span className="relative block aspect-[4/3] overflow-hidden">
                    <ChatWallpaper theme={id} />
                    {active && <Check size={19} aria-hidden className="absolute right-1.5 top-1.5 rounded-full bg-pri p-0.5 text-on-pri" />}
                  </span>
                  <span className="block px-2 py-2">{label}</span>
                </button>
              );
            })}
          </div>
          <section className="space-y-3 rounded-2xl border border-borderhl/40 bg-bgsec p-3">
            {wallpaper.image && <div className="relative h-28 overflow-hidden rounded-xl"><ChatWallpaper theme={preference?.theme} image={wallpaper.image} /></div>}
            <label className="block text-sm font-medium">
              {wallpaper.image ? "Replace wallpaper photo" : "Choose wallpaper photo"}
              <input
                type="file"
                accept="image/jpeg,image/png,image/webp"
                disabled={!owner || settings.savingPreference || savingWallpaper}
                className="mt-2 block w-full text-xs file:mr-2 file:rounded-lg file:border-0 file:bg-pri file:px-3 file:py-2 file:font-medium file:text-on-pri"
                onChange={(event) => {
                  const file = event.currentTarget.files?.[0];
                  event.currentTarget.value = "";
                  if (file) void updateWallpaper(file);
                }}
              />
            </label>
            <p className="text-xs text-txsec">Your photo is saved for this chat in this browser.</p>
            {wallpaper.image && <button type="button" disabled={settings.savingPreference || savingWallpaper} onClick={() => void updateWallpaper(null)} className="rounded-lg px-2 py-1 text-sm text-danger hover:bg-borderhl/25">Remove photo</button>}
          </section>
        </div>
      )}
      {view === "timer" && (
        <div className="space-y-3 p-4">
          <p className="text-sm text-txsec">The timer applies to new messages for both people in this chat.</p>
          <SettingsGroup title="Message timer">
            {timers.map(([seconds, label]) => (
              <button key={seconds} type="button" aria-pressed={currentTimer === seconds}
                disabled={timerRequest.loading || preference?.blocked}
                className="flex w-full items-center justify-between px-4 py-3 text-left text-sm hover:bg-borderhl/20 disabled:opacity-60"
                onClick={async () => {
                  if (seconds === currentTimer) return;
                  setFeedback("");
                  const response = await timerRequest.sendRequest(`${api}/timer`, "PATCH", { seconds });
                  if (response.success && response.data) dispatch(updateChatTimer({ contactId: contact._id, ...response.data }));
                  else setFeedback("Couldn't update the disappearing message timer.");
                }}>
                {label}{currentTimer === seconds && <Check size={16} className="text-pri" aria-hidden />}
              </button>
            ))}
          </SettingsGroup>
        </div>
      )}
      {(view === "clear" || view === "delete") && (
        <div className="space-y-3 p-4">
          <p className="text-sm">{view === "clear" ? "Remove your message history and keep the conversation in your chat list." : "Remove the conversation and its message history from your chat list."} Other participants keep their messages.</p>
          <button type="button" onClick={() => void removeHistory(view)} disabled={management.busy} className="rounded-lg bg-red-700 px-4 py-2 text-sm text-white disabled:opacity-50">{view === "clear" ? "Clear chat for me" : "Delete conversation for me"}</button>
        </div>
      )}
      {view === "block" && (
        <div className="space-y-3 p-4">
          <p className="text-sm">{preference?.blocked ? "Allow new messages and calls with this contact again?" : "Stop new messages and calls between you and this contact?"}</p>
          <button type="button" disabled={settings.savingPreference} onClick={() => void savePreference({ blocked: !preference?.blocked }).then((saved) => { if (saved) changeView("summary"); })} className="rounded-lg bg-red-700 px-4 py-2 text-sm text-white disabled:opacity-50">{preference?.blocked ? "Unblock contact" : "Block contact"}</button>
        </div>
      )}
      {view === "report" && (
        <form className="space-y-3 p-4" onSubmit={(event) => { event.preventDefault(); if (input.trim()) void submitReport(); }}>
          <label className="block text-sm">Reason for reporting
            <textarea required maxLength={500} value={input} onChange={(event) => setInput(event.target.value)} className={`min-h-24 ${fieldStyle}`} />
          </label>
          <p className="text-xs text-txpri/70">The report includes your reason and the account you selected.</p>
          <button type="submit" disabled={!input.trim() || actions.loading} className="rounded-lg bg-red-700 px-4 py-2 text-sm text-white disabled:opacity-50">Submit report</button>
        </form>
      )}
      {viewPic && contact.pic && (
        <div className="fixed inset-0 z-50 grid place-items-center bg-bgpri/90 p-4" onClick={() => setViewPic(false)}>
          <button type="button" aria-label="Close profile photo" className="absolute right-4 top-4 rounded-full p-2"><X size={25} /></button>
          <ProfilePhotoPreview key={contact.pic} src={contact.pic} name={contact.name} />
        </div>
      )}
    </>
  );
}

export default function ContactInfo({ setContactInfo, initialView }: {
  setContactInfo: React.Dispatch<React.SetStateAction<boolean>>;
  initialView?: ContactInfoView;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const contact = useAppSelector((state) => state.chat.selectedContact);
  useUnFocus(["forContactInfo", "openChatSearch", "rightellipsis", "rightpart-menu"], setContactInfo, ref);
  if (!contact) return null;
  return (
    <div ref={ref} className="h-full overflow-y-auto border-l border-borderhl/40 bg-bgtri text-txpri shadow-2xl scrollbar-thin scrollbar-thumb-borderhl/50">
      <ContactInfoContent key={contact._id} contact={contact} initialView={initialView} close={() => setContactInfo(false)} />
    </div>
  );
}
