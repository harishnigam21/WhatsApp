"use client";
import React, { useEffect, useState } from "react";
import SideBar from "./SideBar";
import LeftPart from "./LeftPart";
import { useAppDispatch, useAppSelector } from "@/redux/Store";
import { updateMainLayout } from "@/redux/slices/LayoutSlice";
import WhatsAppLoading from "../loader/WhatsAppLoading";
import { setRightPartActive } from "@/redux/slices/ChatSlice";
import CallTestPanel from "../call/CallTestPanel";
export default function MainLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const dispatch = useAppDispatch();
  const swidth = useAppSelector((store) => store.layout.screenSize.width);
  const mainLoader = useAppSelector((store) => store.layout.mainLoader);
  const hasCall = useAppSelector((store) =>
    ["initiating", "ringing", "connecting", "connected"].includes(store.call.status),
  );
  const { mainLayout, inviteTemplate } = useAppSelector((store) => store.layout);
  const { selectedContact, selectedContactLoading, rightPartActive } =
    useAppSelector((store) => store.chat);
  const [sidebarpop, setSidebarPop] = useState<boolean>(false);
  useEffect(() => {
    let layout;
    if (swidth >= 1080) {
      layout = {
        rightpart: true,
        sidebar: true,
        leftpart: true,
      };
    } else if (swidth >= 768) {
      layout = {
        rightpart: true,
        sidebar: false,
        leftpart: true,
      };
    } else if (swidth >= 420) {
      layout = rightPartActive
        ? { rightpart: true, sidebar: false, leftpart: false }
        : { rightpart: false, sidebar: true, leftpart: true };
    } else {
      layout = rightPartActive
        ? { rightpart: true, sidebar: false, leftpart: false }
        : { rightpart: false, sidebar: false, leftpart: true };
    }

    dispatch(updateMainLayout(layout));
  }, [swidth, dispatch]);
  useEffect(() => {
    if (swidth <= 768) {
      if (rightPartActive) {
        dispatch(
          updateMainLayout({
            sidebar: false,
            leftpart: false,
            rightpart: true,
          }),
        );
      } else {
        dispatch(
          updateMainLayout({
            sidebar: false,
            leftpart: true,
            rightpart: false,
          }),
        );
      }
    }
  }, [rightPartActive]);
  useEffect(() => {
    if (selectedContactLoading && swidth <= 768) {
      dispatch(
        updateMainLayout({
          sidebar: false,
          leftpart: false,
          rightpart: true,
        }),
      );
    }
  }, [selectedContactLoading]);
  useEffect(() => {
    setSidebarPop(false);
  }, [swidth]);
  useEffect(() => {
    if (selectedContact) {
      dispatch(setRightPartActive(true));
    } else {
      dispatch(setRightPartActive(false));
    }
  }, [selectedContact]);
  if (mainLoader) return <WhatsAppLoading animateClass="loading-progress2" />;
  return (
    <section className="relative w-full h-full grow flex overflow-hidden">
      {hasCall && (!selectedContact || !mainLayout.rightpart || inviteTemplate) && (
        <CallTestPanel />
      )}
      {/* sidebar */}
      <SideBar sidebarpop={sidebarpop} setSidebarPop={setSidebarPop} />
      {/* participant and contact list */}
      <LeftPart sidebarpop={sidebarpop} setSidebarPop={setSidebarPop} />
      {/* chat Area */}
      {children}
    </section>
  );
}
