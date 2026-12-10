"use client";
import React, { useEffect, useRef, useState } from "react";
import SideBar from "./SideBar";
import LeftPart from "./LeftPart";
import { useAppDispatch, useAppSelector } from "@/redux/Store";
import { updateMainLayout } from "@/redux/slices/LayoutSlice";
import WhatsAppLoading from "../loader/WhatsAppLoading";
import { setRightPartActive } from "@/redux/slices/ChatSlice";
import CallTestPanel from "../call/CallTestPanel";
import AudioCallInterface from "../call/AudioCallInterface";
import { isActiveCall } from "@/redux/callActions";
import { usePathname } from "next/navigation";
import { getMainPanels } from "./mainPanels";
import { enableMessageAudio } from "@/services/MessageAudio";
import { useMessageExpiry } from "@/hooks/useMessageExpiry";
import { DocumentDraftContext, type DocumentDraft } from "./DocumentDraft";
export default function MainLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const dispatch = useAppDispatch();
  useMessageExpiry();
  const pathname = usePathname();
  const showCalls = pathname === "/calls";
  const swidth = useAppSelector((store) => store.layout.screenSize.width);
  const mainLoader = useAppSelector((store) => store.layout.mainLoader);
  const hasCall = useAppSelector((store) =>
    isActiveCall(store.call.status),
  );
  const inviteTemplate = useAppSelector((store) => store.layout.inviteTemplate);
  const selectedContact = useAppSelector((store) => store.chat.selectedContact?._id);
  const selectedContactLoading = useAppSelector((store) => store.chat.selectedContactLoading);
  const rightPartActive = useAppSelector((store) => store.chat.rightPartActive);
  const [sidebarpop, setSidebarPop] = useState<boolean>(false);
  const documentDraft = useRef<DocumentDraft | null>(null);
  const conversationActive = pathname === "/contact" || inviteTemplate || rightPartActive || selectedContactLoading;
  const mainLayout = getMainPanels(swidth, showCalls, conversationActive);
  useEffect(enableMessageAudio, []);
  useEffect(() => {
    dispatch(updateMainLayout(getMainPanels(swidth, showCalls, conversationActive)));
  }, [conversationActive, dispatch, showCalls, swidth]);
  useEffect(() => {
    setSidebarPop(false);
  }, [showCalls, swidth]);
  useEffect(() => {
    if (selectedContact) {
      dispatch(setRightPartActive(true));
    } else {
      dispatch(setRightPartActive(false));
    }
  }, [selectedContact]);
  if (mainLoader) return <WhatsAppLoading animateClass="loading-progress2" />;
  return (
    <section className={`relative w-full flex overflow-hidden ${showCalls || conversationActive ? "h-dvh max-h-dvh shrink-0" : "h-full grow"}`}>
      <AudioCallInterface />
      {process.env.NODE_ENV === "development" && hasCall && (showCalls || !selectedContact || !mainLayout.rightpart || inviteTemplate) && (
        <CallTestPanel />
      )}
      {/* sidebar */}
      <SideBar sidebarpop={sidebarpop && mainLayout.leftpart} setSidebarPop={setSidebarPop} mainLayout={mainLayout} />
      {/* participant and contact list */}
      <LeftPart sidebarpop={sidebarpop} setSidebarPop={setSidebarPop} mainLayout={mainLayout} />
      {/* chat Area */}
      <DocumentDraftContext.Provider value={documentDraft}>
        <div className={mainLayout.rightpart ? "contents" : "hidden"}>{children}</div>
      </DocumentDraftContext.Provider>
    </section>
  );
}
