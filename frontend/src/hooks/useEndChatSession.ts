"use client";

import { useEffect, useRef, useState } from "react";
import { useAppDispatch, useAppSelector, type AppDispatch } from "@/redux/Store";
import { setLoginStatus } from "@/redux/slices/UserSlice";
import { requestAuthenticatedApi } from "@/utils/authenticatedApi";

const storageKey = "chat-session-ended";
type SessionEndReason = "logout" | "lock";

function returnToSignIn(dispatch: AppDispatch, reason: SessionEndReason) {
  dispatch(setLoginStatus("unauthenticated"));
  window.location.replace(reason === "lock" ? "/login?locked=1" : "/login");
}

export function useEndChatSession() {
  const dispatch = useAppDispatch();
  const owner = useAppSelector((state) => state.user.userInfo?._id);
  const pending = useRef<Promise<boolean> | null>(null);
  const [ending, setEnding] = useState(false);

  const endSession = (reason: SessionEndReason = "logout") => {
    if (pending.current) return pending.current;
    setEnding(true);
    const request = (async () => {
      try {
        const response = await requestAuthenticatedApi("api/auth/logout", {
          method: "POST",
          headers: { "X-Chat-Session-End": "1" },
          cache: "no-store",
          signal: AbortSignal.timeout(10_000),
        });
        if (!response.ok) return false;
      } catch {
        return false;
      }

      try {
        const { auth } = await import("@/utils/firebase");
        await auth.signOut();
      } catch {
        // The backend session is already closed.
      }
      try {
        localStorage.setItem(storageKey, JSON.stringify({ owner, reason, at: Date.now() }));
      } catch {
        // The current tab can still return to sign-in if storage is unavailable.
      }
      returnToSignIn(dispatch, reason);
      return true;
    })().finally(() => {
      pending.current = null;
      setEnding(false);
    });
    pending.current = request;
    return request;
  };

  return { endSession, ending };
}

export function useChatSessionEndListener() {
  const dispatch = useAppDispatch();
  const owner = useAppSelector((state) => state.user.userInfo?._id);

  useEffect(() => {
    if (!owner) return;
    const onStorage = (event: StorageEvent) => {
      if (event.key !== storageKey || !event.newValue) return;
      let message: { owner?: string; reason?: SessionEndReason } | null;
      try {
        message = JSON.parse(event.newValue);
      } catch {
        return;
      }
      if (message?.owner === owner && (message.reason === "logout" || message.reason === "lock")) {
        returnToSignIn(dispatch, message.reason);
      }
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, [dispatch, owner]);
}
