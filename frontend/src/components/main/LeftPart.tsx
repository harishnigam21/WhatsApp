"use client";

import type { getMainPanels } from "./mainPanels";
import React, { useEffect, useRef, useState } from "react";
import ActiveContact from "./ActiveContact";
import Contact from "./Contact";
import { usePathname } from "next/navigation";
import { useAppDispatch, useAppSelector } from "@/redux/Store";
import { mergeInitialContacts, setActiveContact, setContact, type ActiveContact as ChatContact, type Contact as SavedContact } from "@/redux/slices/ChatSlice";
import useApi from "@/hooks/useApi";

export default function LeftPart({
  sidebarpop,
  setSidebarPop,
  mainLayout,
}: {
  sidebarpop: boolean;
  setSidebarPop: React.Dispatch<React.SetStateAction<boolean>>;
  mainLayout: ReturnType<typeof getMainPanels>;
}) {
  const [searchFocus, setSearcFocus] = useState<boolean>(false);
  const [showContact, setShowContact] = useState<boolean>(false);
  const [options, setOptions] = useState<boolean>(false);
  const pathname = usePathname();
  const dispatch = useAppDispatch();
  const userId = useAppSelector((state) => state.user.userInfo?._id);
  const authenticated = useAppSelector((state) => state.user.loginStatus === "authenticated");
  const { sendRequest } = useApi<ChatContact[] | SavedContact[]>();
  const [contactsOwner, setContactsOwner] = useState<string>();
  const syncVersion = useAppSelector((state) => state.chat.sync.version);
  const loadedChatVersion = useRef(syncVersion);
  const loadedContactsVersion = useRef(syncVersion);
  const [error, setError] = useState("");
  const [attempt, retry] = useState(0);
  useEffect(() => {
    if (!mainLayout.leftpart || !authenticated || !userId ||
      (showContact && contactsOwner === userId && loadedContactsVersion.current === syncVersion)) return;
    let active = true;
    setError("");
    const path = showContact ? "api/users/contacts" : "api/users/active-contacts";
    void sendRequest(path).then((response) => {
      if (!active) return;
      if (!response.success || !Array.isArray(response.data)) {
        setError(showContact ? "Could not load contacts." : "Could not load chats.");
        return;
      }
      if (showContact) {
        dispatch(setContact(response.data as SavedContact[]));
        loadedContactsVersion.current = syncVersion;
        setContactsOwner(userId);
      } else {
        const chats = response.data as ChatContact[];
        dispatch(loadedChatVersion.current === syncVersion ? mergeInitialContacts(chats) : setActiveContact(chats));
        loadedChatVersion.current = syncVersion;
      }
    });
    return () => { active = false; };
  }, [attempt, authenticated, contactsOwner, dispatch, mainLayout.leftpart, sendRequest, showContact, syncVersion, userId]);

  useEffect(() => {
    if (pathname == "/contact") {
      setShowContact(true);  
    }
  }, [pathname]);
  return (
    <section
      className={`${mainLayout.leftpart ? `relative ${!mainLayout.rightpart ? "w-full" : "min-w-90 lg:min-w-115"} min-h-full bg-bgsec/40 border-r border-borderhl/40 z-10 flex flex-col` : "hidden"}`}
      onContextMenu={(e) => {
        e.preventDefault();
        setOptions(true);
      }}
    >
      <div className="absolute inset-0 overflow-hidden">
        <div
          className={`absolute inset-0 transition-transform duration-300 ease-in-out motion-reduce:transition-none ${showContact ? "translate-x-full" : "translate-x-0"}`}
        >
          <div className="absolute inset-y-0 right-full w-full">
            <Contact
              showContact={showContact}
              setShowContact={setShowContact}
              searchFocus={searchFocus}
              setSearcFocus={setSearcFocus}
            />
          </div>
          <div className="absolute inset-0" inert={showContact}>
            <ActiveContact
              options={options}
              setOptions={setOptions}
              searchFocus={searchFocus}
              setSearcFocus={setSearcFocus}
              setShowContact={setShowContact}
              sidebarpop={sidebarpop}
              setSidebarPop={setSidebarPop}
              mainLayout={mainLayout}
            />
          </div>
        </div>
      </div>
      {error && <div className="absolute bottom-3 left-3 right-3 z-30 flex items-center justify-between gap-2 rounded-lg bg-bgsec p-3" role="alert">
        <span>{error}</span>
        <button type="button" className="font-semibold text-pri" onClick={() => retry((value) => value + 1)}>Retry</button>
      </div>}
    </section>
  );
}
