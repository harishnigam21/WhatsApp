import useApi from "@/hooks/useApi";
import { addContact, clearSelectedContact, requestChatSync, updateChatPreference, type ChatPreference, type Contact } from "@/redux/slices/ChatSlice";
import { store, useAppDispatch } from "@/redux/Store";
import { useRouter } from "next/navigation";

export function useChatManagement(contactId: string) {
  const dispatch = useAppDispatch();
  const router = useRouter();
  const history = useApi<{ preference?: ChatPreference | null }>();
  const contacts = useApi<{ data: Contact }>();

  async function removeHistory(action: "clear" | "delete") {
    const suffix = action === "clear" ? "/messages" : "";
    const result = await history.sendRequest(`api/chat/${contactId}${suffix}`, "DELETE");
    if (!result.success) return false;
    if (result.data?.preference) dispatch(updateChatPreference(result.data.preference));
    if (action === "delete" && store.getState().chat.selectedContact?._id === contactId) {
      dispatch(clearSelectedContact());
      router.replace("/");
    }
    if (!store.getState().socket.isConnected) {
      dispatch(requestChatSync(contactId));
    }
    return true;
  }

  async function saveContact(name: string) {
    const result = await contacts.sendRequest(`api/contacts/from-chat/${contactId}`, "POST", { name: name.trim() });
    if (!result.success || !result.data?.data) return false;
    dispatch(addContact(result.data.data));
    if (!store.getState().socket.isConnected) {
      dispatch(requestChatSync(contactId));
    }
    return true;
  }

  return { removeHistory, saveContact, busy: history.loading || contacts.loading };
}
