import { createAsyncThunk, createSlice, type PayloadAction } from "@reduxjs/toolkit";
import {
  deleteCallHistoryItem, fetchCallHistory, fetchCallDetails, HistoryApiError,
  type HistoryFilter, type HistoryItem, type HistoryPage,
} from "@/services/calling/callHistoryApi";
import { setLoginStatus, setUser } from "./UserSlice";

interface PageRequest {
  id: string;
  updates: Record<string, HistoryItem>;
}

interface HistoryState {
  ownerId: string | null;
  filter: HistoryFilter;
  items: HistoryItem[];
  nextCursor: string | null;
  hasMore: boolean;
  loaded: boolean;
  pending: PageRequest | null;
  loadingMore: boolean;
  error: string | null;
  errorCursor: string | null;
  usedCursors: string[];
  deleted: Record<string, true>;
  deleting: Record<string, string>;
  deletionError: string | null;
  reconnectVersion: number;
}

const initialState = (ownerId: string | null = null): HistoryState => ({
  ownerId, filter: "all", items: [], nextCursor: null, hasMore: false, loaded: false,
  pending: null, loadingMore: false, error: null, errorCursor: null, usedCursors: [], deleted: {},
  deleting: {}, deletionError: null, reconnectVersion: 0,
});

type ThunkConfig = { state: { callHistory: HistoryState }; rejectValue: string };
const failMessage = (error: unknown, fallback: string) =>
  error instanceof HistoryApiError ? error.message : fallback;

export const loadCallHistory = createAsyncThunk<
  HistoryPage, { cursor: string | null }, ThunkConfig
>("callHistory/load", async ({ cursor }, api) => {
  try {
    return await fetchCallHistory(api.getState().callHistory.filter, cursor, api.signal);
  } catch (error) {
    if (!api.signal.aborted && api.getState().callHistory.pending?.id === api.requestId &&
      error instanceof HistoryApiError && error.status === 401) {
      api.dispatch(setLoginStatus("unauthenticated"));
    }
    return api.rejectWithValue(failMessage(error, "Could not load calls."));
  }
}, {
  condition: ({ cursor }, { getState }) => {
    const state = getState().callHistory;
    return !!state.ownerId && !state.pending &&
      (cursor === null || (state.hasMore && state.nextCursor === cursor && !state.usedCursors.includes(cursor)));
  },
});

export const loadCallDetails = createAsyncThunk<HistoryItem, string, ThunkConfig>(
  "callHistory/details", async (id, api) => {
    const ownerId = api.getState().callHistory.ownerId;
    try {
      return await fetchCallDetails(id, api.signal);
    } catch (error) {
      if (!api.signal.aborted && ownerId === api.getState().callHistory.ownerId && error instanceof HistoryApiError) {
        if (error.status === 401) api.dispatch(setLoginStatus("unauthenticated"));
        if (error.status === 404) api.dispatch(historyDeleted(id));
      }
      return api.rejectWithValue(failMessage(error, "Could not load call details."));
    }
  },
);

export const removeCallHistory = createAsyncThunk<void, string, ThunkConfig>(
  "callHistory/remove", async (id, api) => {
    try {
      await deleteCallHistoryItem(id, api.signal);
    } catch (error) {
      if (!api.signal.aborted && api.getState().callHistory.deleting[id] === api.requestId &&
        error instanceof HistoryApiError && error.status === 401) {
        api.dispatch(setLoginStatus("unauthenticated"));
      }
      return api.rejectWithValue(failMessage(error, "Could not delete the call."));
    }
  }, {
    condition: (id, { getState }) => {
      const state = getState().callHistory;
      return !!state.ownerId && !state.deleted[id] && !state.deleting[id];
    },
  },
);

const matches = (filter: HistoryFilter, item: HistoryItem) =>
  filter === "all" || (filter === "missed" ? item.direction === "incoming" && item.status === "missed"
    : item.direction === filter);

const merge = (state: HistoryState, items: HistoryItem[]) => {
  const byId = new Map(items.map((item) => [item.callId, item]));
  return [...byId.values()].filter((item) => !state.deleted[item.callId] && matches(state.filter, item))
    .sort((a, b) => Date.parse(b.initiatedAt) - Date.parse(a.initiatedAt) || b._id.localeCompare(a._id));
};

const removeItem = (state: HistoryState, callId: string) => {
  state.deleted[callId] = true;
  state.items = state.items.filter((item) => item.callId !== callId);
};

const slice = createSlice({
  name: "callHistory",
  initialState: initialState(),
  reducers: {
    historyFilterChanged(state, { payload }: PayloadAction<HistoryFilter>) {
      if (state.filter === payload) return;
      state.filter = payload;
      state.items = [];
      state.nextCursor = null;
      state.hasMore = false;
      state.loaded = false;
      state.pending = null;
      state.loadingMore = false;
      state.error = null;
      state.errorCursor = null;
      state.usedCursors = [];
    },
    historyUpdated(state, { payload }: PayloadAction<HistoryItem>) {
      if (!state.ownerId || state.deleted[payload.callId]) return;
      if (state.pending) state.pending.updates[payload.callId] = payload;
      state.items = merge(state, [...state.items, payload]);
    },
    historyDeleted(state, { payload }: PayloadAction<string>) {
      if (state.ownerId) removeItem(state, payload);
    },
    historySocketConnected(state, { payload: reconnect }: PayloadAction<boolean>) {
      if (!reconnect && !state.loaded) return;
      state.reconnectVersion++;
      state.pending = null;
      state.loadingMore = false;
    },
    historyViewClosed(state) {
      state.pending = null;
      state.loadingMore = false;
      state.deletionError = null;
    },
  },
  extraReducers: (builder) => builder
    .addCase(setUser, (state, { payload }) => {
      if (payload?._id && state.ownerId !== payload._id) return initialState(payload._id);
    })
    .addCase(setLoginStatus, (state, { payload }) => {
      if (payload === "unauthenticated") return initialState();
    })
    .addCase(loadCallHistory.pending, (state, { meta }) => {
      state.pending = { id: meta.requestId, updates: {} };
      state.loadingMore = meta.arg.cursor !== null;
      state.error = null;
      state.errorCursor = null;
    })
    .addCase(loadCallHistory.fulfilled, (state, { payload, meta }) => {
      if (state.pending?.id !== meta.requestId) return;
      const { cursor } = meta.arg;
      state.items = merge(state, [
        ...(cursor ? payload.data.concat(state.items) : payload.data),
        ...Object.values(state.pending.updates),
      ]);
      state.usedCursors = cursor ? [...state.usedCursors, cursor] : [];
      state.hasMore = payload.hasMore && !!payload.nextCursor && !state.usedCursors.includes(payload.nextCursor);
      state.nextCursor = state.hasMore ? payload.nextCursor : null;
      state.loaded = true;
      state.pending = null;
      state.loadingMore = false;
    })
    .addCase(loadCallHistory.rejected, (state, { payload, meta }) => {
      if (state.pending?.id !== meta.requestId) return;
      state.pending = null;
      state.loadingMore = false;
      if (!meta.aborted) {
        state.error = payload ?? "Could not load calls.";
        state.errorCursor = meta.arg.cursor;
      }
    })
    .addCase(removeCallHistory.pending, (state, { meta }) => {
      state.deleting[meta.arg] = meta.requestId;
      state.deletionError = null;
    })
    .addCase(removeCallHistory.fulfilled, (state, { meta }) => {
      if (state.deleting[meta.arg] !== meta.requestId) return;
      delete state.deleting[meta.arg];
      removeItem(state, meta.arg);
    })
    .addCase(removeCallHistory.rejected, (state, { meta, payload }) => {
      if (state.deleting[meta.arg] !== meta.requestId) return;
      delete state.deleting[meta.arg];
      if (!meta.aborted && !state.deleted[meta.arg]) state.deletionError = payload ?? "Could not delete the call.";
    }),
});

export const { historyFilterChanged, historyUpdated, historyDeleted, historySocketConnected, historyViewClosed } = slice.actions;
export default slice.reducer;
