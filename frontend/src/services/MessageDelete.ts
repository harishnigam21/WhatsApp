import useApi from "@/hooks/useApi";
import {
  clearSelectionFor,
  deleteMsg,
  setSelectedFor,
} from "@/redux/slices/ChatSlice";
import { store, useAppSelector } from "@/redux/Store";
import toast from "react-hot-toast";
import { useDispatch } from "react-redux";
import { playMessageSound } from "./MessageAudio";

export const handleDeleteMessage = () => {
  const dispatch = useDispatch();
  const { sendRequest, loading } = useApi();
  const selectedContact = useAppSelector(
    (item) => item.chat.selectedContact?._id,
  );
  const handleDelete = async (ids: string[]) => {
    if (ids.length == 0 || !selectedContact) return;
    try {
      const result = await sendRequest(`api/message/${selectedContact}`, "DELETE", { ids });
      if (!result.success || !Array.isArray(result.data)) throw new Error("Failed to delete");
      const data = result.data as Parameters<typeof deleteMsg>[0];
      if (data.some((message) => message.deletedFor || message.deletedForEveryone || message.inTrash)) playMessageSound("deleted");
      if (store.getState().chat.selectedContact?._id === selectedContact) {
        dispatch(deleteMsg(data));
        dispatch(clearSelectionFor());
        dispatch(setSelectedFor(false));
      }
    } catch (error) {
      let msg = "Failed to delete";
      if (error instanceof Error) msg = error.message;
      toast.error(msg);
    }
  };

  return { handleDelete, loading };
};
