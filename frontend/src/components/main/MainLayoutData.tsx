"use client";
import {
  setActiveContact,
  setContact,
} from "@/redux/slices/ChatSlice";
import { setMainLoader } from "@/redux/slices/LayoutSlice";
import { setLoginStatus, setUser, User } from "@/redux/slices/UserSlice";
import { useAppDispatch } from "@/redux/Store";
import { useRouter } from "next/navigation";
import { useEffect } from "react";
export default function MainLayoutData({
  dataUser,
}: {
  dataUser: User | null;
}) {
  const dispatch = useAppDispatch();
  const router = useRouter();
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
