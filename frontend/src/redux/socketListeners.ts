import { RootState } from "./Store";
import { listenerMiddleware } from "./listenerMiddleware";
import { addReceiverMessage } from "./slices/ChatSlice";
import { sendSocketRequest } from "./slices/SocketSlice";
import toast from "react-hot-toast";
listenerMiddleware.startListening({
  actionCreator: addReceiverMessage,

  effect: async (action, listenerApi) => {
    const { data } = action.payload;
    const state = listenerApi.getState() as RootState;
    if (state.chat.selectedContact?._id == data.sender_id) {
      listenerApi.dispatch(
        sendSocketRequest({
          event: "seen",
          data: {
            msg_id: data._id,
            sender_id: data.sender_id,
            receiver_id: data.receiver_id,
          },
        }),
      );
    } else if (state.chat.preferences && !state.chat.preferences[data.sender_id]?.muted &&
      !state.chat.preferences[data.sender_id]?.restricted) {
      const sender = action.payload.sender?.name || state.chat.activeContacts.find(({ _id }) => _id === data.sender_id)?.name;
      toast(sender ? `New message from ${sender}` : "New message", { id: `message:${data.sender_id}` });
    }
  },
});
