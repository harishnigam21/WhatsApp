import { createSlice, PayloadAction } from "@reduxjs/toolkit";

interface stateProps {
  isConnected: boolean;
  outbox: Record<string, OutgoingMessage>;
}
export type OutgoingMessage = { id: string; receiverId: string; content: string; replyToId?: string; status: "sending" | "failed" };

const initialState: stateProps = {
  isConnected: false,
  outbox: {},
};
const SocketSlice = createSlice({
  name: "socket",
  initialState,
  reducers: {
    setConnectionStatus: (state, action: PayloadAction<boolean>) => {
      state.isConnected = action.payload;
    },
    sendText: (state, action: PayloadAction<Omit<OutgoingMessage, "status">>) => {
      state.outbox[action.payload.id] = { ...action.payload, status: "sending" };
    },
    markTextFailed: (state, { payload }: PayloadAction<string>) => {
      if (state.outbox[payload]) state.outbox[payload].status = "failed";
    },
    removeText: (state, { payload }: PayloadAction<string>) => { delete state.outbox[payload]; },
    clearOutbox: (state) => { state.outbox = {}; },
    sendSocketRequest: (
      state,
      action: PayloadAction<{
        event: string;
        data: unknown;
      }>,
    ) => {},
  },
});
export const { setConnectionStatus, sendSocketRequest, sendText, markTextFailed, removeText, clearOutbox } = SocketSlice.actions;
export default SocketSlice.reducer;
