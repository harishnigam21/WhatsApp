"use client";
import {
  setActiveContact,
  setContact,
  setChatPreferences,
  type ChatPreference,
} from "@/redux/slices/ChatSlice";
import { setMainLoader } from "@/redux/slices/LayoutSlice";
import { setLoginStatus, setUser, User } from "@/redux/slices/UserSlice";
import { store, useAppDispatch, useAppSelector } from "@/redux/Store";
import useApi from "@/hooks/useApi";
import { useChatSessionEndListener } from "@/hooks/useEndChatSession";
import { useRouter } from "next/navigation";
import { useEffect } from "react";
export default function MainLayoutData({
  dataUser,
}: {
  dataUser: User | null;
}) {
  useChatSessionEndListener();
  const dispatch = useAppDispatch();
  const router = useRouter();
  const connected = useAppSelector((state) => state.socket.isConnected);
  const { sendRequest } = useApi<ChatPreference[]>();
  useEffect(() => {
    if (!dataUser?._id) return;
    let active = true;
    const before = store.getState().chat.preferences;
    void sendRequest("api/chat/preferences").then((response) => {
      if (active && response.success && Array.isArray(response.data)) {
        const refreshed = new Map(response.data.map((item) => [item.contactId, item]));
        for (const item of Object.values(store.getState().chat.preferences ?? {})) {
          if (item !== before?.[item.contactId]) refreshed.set(item.contactId, item);
        }
        dispatch(setChatPreferences([...refreshed.values()]));
      }
    });
    return () => { active = false; };
  }, [connected, dataUser?._id, dispatch, sendRequest]);
  useEffect(() => {
    dispatch(setLoginStatus("loading"));
    dispatch(setContact([]));
    dispatch(setActiveContact([]));
    if (!dataUser) {
      dispatch(setLoginStatus("unauthenticated"));
      router.push("/login");
    } else {
      dispatch(setUser(dataUser));
      dispatch(setLoginStatus("authenticated"));
      if (dataUser._id) {
        dispatch({ type: "socket/connect", payload: dataUser._id });
      }
    }
    dispatch(setMainLoader(false));
  }, []);
  return null;
}
