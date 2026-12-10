"use client";

import type { getMainPanels } from "./mainPanels";
import React, { useEffect, useRef, useState } from "react";
import ActiveContact from "./ActiveContact";
import Contact from "./Contact";
import { usePathname } from "next/navigation";
import { useAppDispatch, useAppSelector } from "@/redux/Store";
import { mergeInitialContacts, setActiveContact, setContact, type ActiveContact as ChatContact, type Contact as SavedContact } from "@/redux/slices/ChatSlice";
import useApi, { type ApiResponse } from "@/hooks/useApi";
import { useActiveContactsRequest } from "@/hooks/useActiveContactsRequest";

type LoadedList = { owner: string; version: number };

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
  const loadActiveContacts = useActiveContactsRequest();
  const syncVersion = useAppSelector((state) => state.chat.sync.version);
  const loadedChats = useRef<LoadedList | null>(null);
  const loadedContacts = useRef<LoadedList | null>(null);
  const pending = useRef(new Map<string, Promise<ApiResponse<ChatContact[] | SavedContact[]>>>());
  const [error, setError] = useState("");
  const [attempt, retry] = useState(0);
  useEffect(() => {
    if (!mainLayout.leftpart || !authenticated || !userId) return;
    const loaded = showContact ? loadedContacts : loadedChats;
    setError("");
    if (loaded.current?.owner === userId && loaded.current.version === syncVersion) return;

    let active = true;
    const key = `${userId}:${syncVersion}:${showContact}`;
    let request = pending.current.get(key);
    if (!request) {
      request = (showContact ? sendRequest("api/users/contacts") : loadActiveContacts()).finally(() => pending.current.delete(key));
      pending.current.set(key, request);
    }
    void request.then((response) => {
      if (!active) return;
      if (!response.success || !Array.isArray(response.data)) {
        setError(showContact ? "Could not load contacts." : "Could not load chats.");
        return;
      }
      if (showContact) {
        dispatch(setContact(response.data as SavedContact[]));
      } else {
        const chats = response.data as ChatContact[];
        dispatch(loaded.current || syncVersion !== 0 ? setActiveContact(chats) : mergeInitialContacts(chats));
      }
      loaded.current = { owner: userId, version: syncVersion };
    });
    return () => { active = false; };
  }, [attempt, authenticated, dispatch, loadActiveContacts, mainLayout.leftpart, sendRequest, showContact, syncVersion, userId]);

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
              showContact={mainLayout.leftpart && showContact}
              setShowContact={setShowContact}
              searchFocus={searchFocus}
              setSearcFocus={setSearcFocus}
            />
          </div>
          <div className="absolute inset-0" inert={showContact}>
            <ActiveContact
              searchVisible={mainLayout.leftpart && !showContact}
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
