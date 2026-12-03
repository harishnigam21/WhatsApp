"use client";

import { useUnFocus } from "@/hooks/useUnFocus";
import { clearSelectedContact } from "@/redux/slices/ChatSlice";
import { useAppDispatch, useAppSelector } from "@/redux/Store";
import {
  Bot,
  Images,
  MessageCircleCode,
  MessageSquare,
  PanelLeftClose,
  Phone,
  ScanSquare,
  UserGroup,
  UserRound,
} from "lucide-react";
import Image from "next/image";
import { usePathname, useRouter } from "next/navigation";
import { useRef } from "react";
import type { getMainPanels } from "./mainPanels";
import SiteThemeToggle from "./SiteThemeToggle";

export default function SideBar({
  sidebarpop,
  setSidebarPop,
  mainLayout,
}: {
  sidebarpop: boolean;
  setSidebarPop: React.Dispatch<React.SetStateAction<boolean>>;
  mainLayout: ReturnType<typeof getMainPanels>;
}) {
  const user = useAppSelector((store) => store.user.userInfo);
  const router = useRouter();
  const pathname = usePathname();
  const dispatch = useAppDispatch();
  const menuRef = useRef<HTMLDivElement>(null);
  useUnFocus("sidebarbtn", setSidebarPop, menuRef);
  return (
    <section
      ref={menuRef}
      className={`flex flex-col pt-3 items-center gap-1 bg-sidebar-surface ${mainLayout.sidebar ? "w-16 min-h-full p-2 border-r border-borderhl/40" : sidebarpop ? "fixed left-0 z-50 w-16 min-h-full p-2 border-r border-borderhl/40" : "hidden"}`}
    >
      <div className="flex flex-col items-center gap-1">
        {mainLayout.leftpart && !mainLayout.sidebar && sidebarpop && (
          <div
            id="sidebarbtn"
            title="open sidebar"
            className="hover:bg-borderhl/30 active:bg-borderhl/30 rounded-full p-2.5 cursor-pointer transition-all"
            onClick={() => {
              setSidebarPop(false);
            }}
          >
            <PanelLeftClose />
          </div>
        )}
        {[
          {
            icon: MessageSquare,
            name: "Chats",
            onClick: () => {
              dispatch(clearSelectedContact());
              router.replace("/");
            },
          },
          { icon: Phone, name: "Calls", onClick: () => {
            setSidebarPop(false);
            router.push("/calls");
          } },
          { icon: ScanSquare, name: "Status", onClick: () => {} },
          { icon: MessageCircleCode, name: "Channels", onClick: () => {} },
          { icon: UserGroup, name: "Communities", onClick: () => {} },
        ].map((item, i) => (
          <button
            type="button"
            title={item.name}
            aria-label={item.name}
            aria-current={item.name === "Calls" && pathname === "/calls" ? "page" : undefined}
            key={`sidebar/up_part/icon/${i}`}
            className="hover:bg-borderhl/30 active:bg-borderhl/30 aria-[current=page]:bg-borderhl/40 rounded-full p-2.5 cursor-pointer transition-all"
            onClick={item.onClick}
          >
            <item.icon className="" size={20} />
          </button>
        ))}
      </div>
      <hr className="w-8/10 border border-borderhl/40 my-2" />
      <div className="flex flex-col h-full justify-between items-center grow gap-1">
        <div className="hover:bg-borderhl/30 active:bg-borderhl/30 rounded-full p-2.5 cursor-pointer transition-all">
          <Bot className="" size={24} />
        </div>
        <div className="flex flex-col items-center gap-4 pb-4">
          <SiteThemeToggle />
          <div className="hover:bg-borderhl/30 active:bg-borderhl/30 rounded-full p-2.5 cursor-pointer transition-all">
            <Images className="" size={20}>
              <title>Media</title>
            </Images>
          </div>
          {user?.pic ? (
            <div className="rounded-full size-6 overflow-hidden">
              <Image
                src={user.pic}
                loading="eager"
                width={6}
                height={6}
                alt="user image"
                className="w-full h-full"
              />
            </div>
          ) : (
            <div className="bg-borderhl rounded-full size-6 cursor-pointer flex items-center justify-center">
              <UserRound size={10}>
                <title>You</title>
              </UserRound>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
