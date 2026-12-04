import { useUnFocus } from "@/hooks/useUnFocus";
import {
  LockKeyhole,
  LogOut,
  MessageSquareText,
  ShieldCheck,
  SquareCheck,
  Star,
} from "lucide-react";
import React, { useRef } from "react";
import { MdGroupAdd } from "react-icons/md";
import Link from "next/link";
import { useAppSelector } from "@/redux/Store";

export default function LeftPartMenu({
  setOptions,
  onStarred,
  onSelect,
  onMarkUnread,
  onEndSession,
  busy,
}: {
  setOptions: React.Dispatch<React.SetStateAction<boolean>>;
  onStarred: () => void;
  onSelect: () => void;
  onMarkUnread: () => void;
  onEndSession: (mode?: "lock") => void;
  busy: boolean;
}) {
  const optionRef = useRef<HTMLOListElement>(null);
  const canModerate = useAppSelector((state) => state.user.userInfo?.canModerate);
  useUnFocus("leftellipsis", setOptions, optionRef);
  return (
    <ol
      ref={optionRef}
      className="flex flex-col items-center gap-0.5 rounded-xl absolute top-10 right-0 border border-borderhl/40 bg-[color-mix(in_srgb,var(--color-bgpri)_100%,var(--color-borderhl)_40%)] whitespace-nowrap min-w-fit p-1 z-100"
    >
      {[
        { icon: MdGroupAdd, name: "New Group", disabled: true, title: "Group chats are unavailable" },
        { icon: Star, name: "Starred messages", run: onStarred },
        { icon: SquareCheck, name: "Select chats", run: onSelect },
        { icon: MessageSquareText, name: "Mark all as unread", run: onMarkUnread },
        { icon: LockKeyhole, name: "App lock", run: () => onEndSession("lock"), title: "Require sign-in to unlock" },
        { icon: LogOut, name: "Log out", run: () => onEndSession() },
      ].map((item, i) => (
        <React.Fragment key={`leftpart/menu/${i}`}>
          <li className="w-full" title={item.title}>
            <button type="button" disabled={busy || item.disabled} onClick={item.run} className="flex w-full items-center gap-2 rounded-md px-3 py-2 text-left text-sm font-medium enabled:hover:bg-borderhl/40 disabled:opacity-50">
              <item.icon size={16} aria-hidden />
              {item.name}
            </button>
          </li>
          {i === 3 && <li aria-hidden className="my-1 w-full border-t border-borderhl/40" />}
        </React.Fragment>
      ))}
      {canModerate && <li className="w-full border-t border-borderhl/40 pt-1">
        <Link href="/moderation" onClick={() => setOptions(false)} className="flex items-center gap-2 rounded-md px-3 py-2 text-sm font-medium hover:bg-borderhl/40">
          <ShieldCheck size={16} aria-hidden /> Moderation
        </Link>
      </li>}
    </ol>
  );
}
