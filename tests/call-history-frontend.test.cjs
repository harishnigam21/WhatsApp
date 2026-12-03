"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");
const Module = require("node:module");
const { deferred, settle } = require("./support.cjs");
const { configureStore } = require("../frontend/node_modules/@reduxjs/toolkit");
const history = require("../frontend/src/redux/slices/CallHistorySlice.ts");
const { setUser, setLoginStatus, default: user } = require("../frontend/src/redux/slices/UserSlice.ts");
const { fetchCallHistory } = require("../frontend/src/services/calling/callHistoryApi.ts");
const { historyAudioCallback, initiateCall } = require("../frontend/src/redux/callActions.ts");

const id = (number) => number.toString(16).padStart(24, "0");
const row = (number, props = {}) => ({
  _id: id(number),
  callId: `00000000-0000-4000-8000-${number.toString(16).padStart(12, "0")}`,
  direction: "incoming", type: "audio", status: "completed",
  otherParticipant: { _id: id(20), name: "Contact", pic: null },
  initiatedAt: "2026-12-03T10:00:00.000Z", answeredAt: null, connectedAt: null,
  endedAt: "2026-12-03T10:00:05.000Z", durationSeconds: 0, endReason: "hangup",
  ...props,
});
const page = (data, nextCursor = null) => Response.json({
  success: true, data, hasMore: nextCursor !== null, nextCursor,
});

const makeStore = (middleware) => {
  const store = configureStore({
    reducer: { callHistory: history.default, user },
    middleware: (get) => middleware ? get().concat(middleware) : get(),
  });
  store.dispatch(setUser({ _id: id(1) }));
  store.dispatch(setLoginStatus("authenticated"));
  return store;
};

test("history requests use the authenticated proxy and the existing access-cookie refresh", async (t) => {
  const results = [
    Response.json({ issue: "token expired" }, { status: 401 }),
    Response.json({ actk: "test-access-cookie" }),
    page([row(1)]),
  ];
  const requested = [];
  t.mock.method(global, "fetch", async (url, options) => {
    requested.push([String(url), options.credentials, options.method]);
    return results.shift();
  });
  const response = await fetchCallHistory("missed", "opaque_2", new AbortController().signal);
  assert.equal(response.data.length, 1);
  assert.deepEqual(requested[0], ["/api/proxy/api/call/history?direction=incoming&status=missed&cursor=opaque_2", "include", "GET"]);
  assert.match(requested[1][0], /\/api\/auth\/refresh$/);
  assert.equal(requested[1][1], "include");
  assert.deepEqual(requested[2], requested[0]);
});

test("history merges pages and socket edits, keeps timestamp ties ordered, and rejects stale filter responses", async (t) => {
  const store = makeStore();
  const read = () => store.getState().callHistory;
  const a = row(1);
  const b = row(2);
  const c = row(3);
  const first = deferred();
  const next = deferred();
  const obsolete = deferred();
  const requests = [first.promise, next.promise, obsolete.promise, Promise.resolve(page([row(4, { status: "missed" })]))];
  const fetch = t.mock.method(global, "fetch", () => requests.shift());
  const begin = store.dispatch(history.loadCallHistory({ cursor: null }));
  assert.ok(read().pending);
  store.dispatch(history.historyUpdated(c));
  store.dispatch(history.historyDeleted(a.callId));
  first.resolve(page([a, b], "next"));
  await begin;
  assert.deepEqual(read().items.map(({ callId }) => callId), [c.callId, b.callId]);

  const more = store.dispatch(history.loadCallHistory({ cursor: "next" }));
  await store.dispatch(history.loadCallHistory({ cursor: "next" }));
  assert.equal(fetch.mock.callCount(), 2);
  assert.equal(read().loadingMore, true);
  const updated = { ...b, otherParticipant: { ...b.otherParticipant, name: "New name" } };
  store.dispatch(history.historyUpdated(updated));
  next.resolve(page([a, b, c], "last"));
  await more;
  assert.deepEqual(read().items.map(({ callId }) => callId), [c.callId, b.callId]);
  assert.equal(read().items[1].otherParticipant.name, "New name");
  const stale = store.dispatch(history.loadCallHistory({ cursor: "last" }));
  store.dispatch(history.historyFilterChanged("missed"));
  await store.dispatch(history.loadCallHistory({ cursor: null }));
  obsolete.resolve(page([a, b], "stale"));
  await stale;
  assert.deepEqual(read().items.map(({ status }) => status), ["missed"]);
  assert.equal(read().hasMore, false);
  await store.dispatch(history.loadCallHistory({ cursor: "last" }));
  assert.equal(fetch.mock.callCount(), 4);
});

test("personal deletion and account cleanup fence asynchronous requests", async (t) => {
  const store = makeStore();
  const staleDelete = deferred();
  const staleSession = deferred();
  const item = row(1);
  const requests = [staleDelete.promise, staleSession.promise];
  const signals = [];
  const fetch = t.mock.method(global, "fetch", (_path, options) => {
    signals.push(options);
    return requests.shift();
  });
  store.dispatch(history.historyUpdated(item));
  const deletion = store.dispatch(history.removeCallHistory(item.callId));
  await store.dispatch(history.removeCallHistory(item.callId));
  assert.equal(fetch.mock.callCount(), 1);
  assert.equal(signals[0].method, "DELETE");
  store.dispatch(history.historyDeleted(item.callId));
  staleDelete.resolve(Response.json({ success: true }));
  await deletion;
  store.dispatch(history.historyUpdated(item));
  assert.deepEqual(store.getState().callHistory.items, []);

  const loading = store.dispatch(history.loadCallHistory({ cursor: null }));
  store.dispatch(setUser({ _id: id(2) }));
  loading.abort();
  assert.equal(signals[1].signal.aborted, true);
  staleSession.resolve(page([item]));
  await loading;
  assert.equal(store.getState().callHistory.ownerId, id(2));
  assert.deepEqual(store.getState().callHistory.items, []);
  store.dispatch(history.historyUpdated(item));
  store.dispatch(setLoginStatus("unauthenticated"));
  assert.deepEqual(store.getState().callHistory.items, []);
  assert.equal(store.getState().callHistory.ownerId, null);
  assert.deepEqual(store.getState().callHistory.deleted, {});
});

test("details request returns the backend record and removes a now-inaccessible item", async (t) => {
  const store = makeStore();
  const item = row(1);
  let missing = false;
  t.mock.method(global, "fetch", async (url, request) => {
    assert.equal(url, "/api/proxy/api/call/history/" + item.callId);
    assert.equal(request.method, "GET");
    return missing ? Response.json({ success: false, message: "Call record not found" }, { status: 404 })
      : Response.json({ success: true, data: item });
  });
  store.dispatch(history.historyUpdated(item));
  assert.deepEqual(await store.dispatch(history.loadCallDetails(item.callId)).unwrap(), item);
  missing = true;
  await store.dispatch(history.loadCallDetails(item.callId));
  assert.deepEqual(store.getState().callHistory.items, []);
});

test("existing socket routes handle multi-device notifications and fence a replaced account", async (t) => {
  const sockets = [];
  const original = Module._load;
  t.mock.method(Module, "_load", function (name, parent, ...args) {
    if (name === "socket.io-client" && parent?.filename.endsWith("socketMiddleware.ts")) {
      return { io() {
        const handlers = new Map();
        const socket = {
          id: String(sockets.length), connected: true, on(event, run) {
            handlers.set(event, [...(handlers.get(event) ?? []), run]);
          },
          disconnect() { this.connected = false; },
          emit() {},
          receive(event, payload) { handlers.get(event)?.forEach((run) => run(payload)); },
        };
        socket.volatile = socket;
        sockets.push(socket);
        return socket;
      } };
    }
    return original.call(this, name, parent, ...args);
  });
  const { socketMiddleware } = require("../frontend/src/redux/socketMiddleware.ts");
  const { default: call } = require("../frontend/src/redux/slices/CallSlice.ts");
  const { default: socketReducer } = require("../frontend/src/redux/slices/SocketSlice.ts");
  const store = configureStore({
    reducer: { callHistory: history.default, user, call, socket: socketReducer },
    middleware: (get) => get().concat(socketMiddleware),
  });
  const state = () => store.getState().callHistory;
  const item = row(1);
  const read = deferred();
  const fetch = t.mock.method(global, "fetch", () => read.promise);
  store.dispatch(setUser({ _id: id(1) }));
  store.dispatch({ type: "socket/connect", payload: id(1) });
  sockets[0].receive("call:history-updated", item);
  sockets[0].receive("call:history-updated", item);
  assert.equal(state().items.length, 1);
  sockets[0].receive("call:history-deleted", { callId: item.callId });
  assert.deepEqual(state().items, []);
  const loading = store.dispatch(history.loadCallHistory({ cursor: null }));
  sockets[0].receive("connect");
  assert.equal(state().reconnectVersion, 0);
  assert.equal(state().pending.id, loading.requestId);
  sockets[0].receive("connect");
  assert.equal(state().reconnectVersion, 1);
  read.resolve(page([item]));
  await loading;
  assert.deepEqual(state().items, []);
  assert.equal(fetch.mock.callCount(), 1);
  store.dispatch(setUser({ _id: id(2) }));
  sockets[0].receive("call:history-updated", row(2));
  assert.deepEqual(state().items, []);
  store.dispatch({ type: "socket/connect", payload: id(2) });
  sockets[1].receive("call:history-updated", row(2));
  assert.equal(state().items.length, 1);
  store.dispatch({ type: "socket/disconnect" });
  await settle();
});

test("history audio callback uses the existing call action and handles missing or video contacts", () => {
  const item = row(1);
  assert.deepEqual(historyAudioCallback(item), initiateCall({ receiverId: id(20), type: "audio" }));
  assert.equal(historyAudioCallback({ ...item, type: "video" }), null);
  assert.equal(historyAudioCallback({ ...item, otherParticipant: { _id: id(20), name: null, pic: null } }), null);
});

test("Next history proxy forwards cookies, cursor, method, status and error body", async (t) => {
  const key = "NEXT_PUBLIC_BACKEND_HOST";
  const previous = process.env[key];
  process.env[key] = "https://backend.example.test";
  t.after(() => { if (previous === undefined) delete process.env[key]; else process.env[key] = previous; });
  const original = Module._load;
  t.mock.method(Module, "_load", function (name, parent, ...args) {
    if (name === "next/headers") return { cookies: async () => ({ get: () => ({ value: "fixture" }) }) };
    return original.call(this, name, parent, ...args);
  });
  const observed = [];
  t.mock.method(global, "fetch", async (url, options) => {
    assert.equal(url.origin, "https://backend.example.test");
    if (!url.pathname.startsWith("/api/call/history")) {
      assert.equal(options.headers.get("cookie"), null);
      assert.equal(options.headers.get("authorization"), "Bearer fixture");
      if (options.method === "POST") assert.equal(options.body.byteLength, 3);
      return Response.json({ success: true });
    }
    assert.equal(options.redirect, "error");
    observed.push([url.pathname, url.search, options.method, options.headers.get("cookie")]);
    assert.equal(options.headers.get("authorization"), null);
    return Response.json({ success: false, message: "Call record not found" }, { status: 404 });
  });
  const proxy = require("../frontend/src/app/api/proxy/[...path]/route.ts");
  const callId = row(1).callId;
  for (const [method, parts, search] of [["GET", ["api", "call", "history"], "?cursor=opaque_1"], ["DELETE", ["api", "call", "history", callId], ""]]) {
    const response = await proxy[method]({
      method, headers: new Headers(), arrayBuffer: async () => new ArrayBuffer(0),
      nextUrl: new URL("https://frontend.example.test" + search),
    }, { params: Promise.resolve({ path: parts }) });
    assert.equal(response.status, 404);
    assert.equal(response.headers.get("cache-control"), "no-store");
    assert.deepEqual(await response.json(), { success: false, message: "Call record not found" });
  }
  assert.deepEqual(observed, [
    ["/api/call/history", "?cursor=opaque_1", "GET", "actk=fixture"],
    ["/api/call/history/" + callId, "", "DELETE", "actk=fixture"],
  ]);
  for (const [method, path] of [["GET", ["api", "chat"]], ["GET", ["api", "users", "contacts"]],
    ["POST", ["api", "message", "attachment"]], ["GET", ["api", "auth", "refresh"]]]) {
    const response = await proxy[method]({
      method, headers: new Headers(), arrayBuffer: async () => new ArrayBuffer(3),
      nextUrl: new URL("https://frontend.example.test"),
    }, { params: Promise.resolve({ path }) });
    assert.equal(response.status, 200);
  }
  const invalidPath = await proxy.GET({
    method: "GET", headers: new Headers(), nextUrl: new URL("https://frontend.example.test"),
  }, { params: Promise.resolve({ path: ["api", "call", "history", ".."] }) });
  assert.equal(invalidPath.status, 400);
  assert.equal(invalidPath.headers.get("cache-control"), "no-store");
});

test("pagination observes the scroll pane, stops automatic cascades and releases listeners", (t) => {
  const { observeHistoryPagination } = require("../frontend/src/services/calling/observeHistoryPagination.ts");
  const observers = [];
  const original = Object.getOwnPropertyDescriptor(globalThis, "IntersectionObserver");
  Object.defineProperty(globalThis, "IntersectionObserver", {
    configurable: true, value: class {
      constructor(callback, options) { Object.assign(this, { callback, options }); observers.push(this); }
      observe(target) { this.target = target; }
      disconnect() { this.disconnected = true; }
      enter() { this.callback([{ isIntersecting: true }]); }
    },
  });
  t.after(() => {
    if (original) Object.defineProperty(globalThis, "IntersectionObserver", original);
    else delete globalThis.IntersectionObserver;
  });
  const root = Object.assign(new EventTarget(), { clientHeight: 500, scrollHeight: 540, scrollTop: 0 });
  const target = {};
  const progress = { scrollTop: 0, underfillUsed: false };
  let calls = 0;
  const connect = () => observeHistoryPagination(root, target, progress, () => calls++);
  const cleanup = connect();
  assert.equal(observers[0].options.root, root);
  assert.equal(observers[0].target, target);
  observers[0].enter();
  assert.equal(calls, 0);
  root.scrollTop = 25;
  root.dispatchEvent(new Event("scroll"));
  observers[0].enter();
  assert.equal(calls, 1);
  cleanup();
  assert.equal(observers[0].disconnected, true);
  root.scrollHeight = 590;
  const nextCleanup = connect();
  observers[1].enter();
  assert.equal(calls, 1);
  nextCleanup();
  root.scrollHeight = 480;
  root.scrollTop = 0;
  const shortCleanup = connect();
  observers[2].enter();
  observers[2].enter();
  assert.equal(calls, 2);
  shortCleanup();
  observers[2].enter();
  assert.equal(calls, 2);
  for (const height of [620, 740, 860]) {
    root.clientHeight = root.scrollHeight = height;
    const stop = connect();
    observers.at(-1).enter();
    stop();
  }
  assert.equal(calls, 2, "an expanding scroll root cannot fetch every page");
  root.clientHeight = 500;
  root.scrollTop = 300;
  const stop = connect();
  observers.at(-1).enter();
  assert.equal(calls, 2, "a restored position is not a new scroll");
  root.scrollTop = 330;
  root.dispatchEvent(new Event("scroll"));
  assert.equal(calls, 3);
  stop();
});

test("Calls and conversations use the shared responsive panel slots", () => {
  const { getMainPanels } = require("../frontend/src/components/main/mainPanels.ts");
  assert.deepEqual(getMainPanels(1080, true, false), { sidebar: true, leftpart: true, rightpart: true });
  assert.deepEqual(getMainPanels(768, true, false), { sidebar: false, leftpart: true, rightpart: true });
  for (const width of [0, 375, 767]) {
    assert.deepEqual(getMainPanels(width, true, false), { sidebar: false, leftpart: false, rightpart: true });
    assert.deepEqual(getMainPanels(width, false, true), getMainPanels(width, true, false));
    const chats = getMainPanels(width, false, false);
    assert.equal(chats.leftpart, true);
    assert.equal(chats.rightpart, false);
  }
});

test("the Calls route renders in the right pane and retains the active-call controls", (t) => {
  const fs = require("node:fs");
  const ts = require("../frontend/node_modules/typescript");
  const React = require("../frontend/node_modules/react");
  const { renderToStaticMarkup } = require("../frontend/node_modules/react-dom/server");
  const previous = require.extensions[".tsx"];
  require.extensions[".tsx"] = (module, filename) => {
    const source = fs.readFileSync(filename, "utf8");
    const result = ts.transpileModule(source, { compilerOptions: {
      module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022,
      esModuleInterop: true, jsx: ts.JsxEmit.ReactJSX,
    } });
    module._compile(result.outputText, filename);
  };
  t.after(() => {
    if (previous) require.extensions[".tsx"] = previous;
    else delete require.extensions[".tsx"];
  });

  let pathname = "/calls";
  const state = {
    layout: { screenSize: { width: 1080 }, mainLoader: false },
    chat: { rightPartActive: false, selectedContact: null, Contacts: [], activeContacts: [] },
    callHistory: { items: [] },
    socket: { isConnected: true },
    call: { status: "connected", type: "audio", direction: "outgoing", mediaRecoveryStatus: "idle" },
  };
  const element = React.createElement;
  const dispatched = [];
  const original = Module._load;
  t.mock.method(Module, "_load", function (name, parent, ...args) {
    if (name === "next/navigation") return { usePathname: () => pathname };
    if (name === "@/redux/Store") return { useAppSelector: (select) => select(state), useAppDispatch: () => (action) => dispatched.push(action) };
    if (name === "react" && parent?.filename.endsWith("AudioCallInterface.tsx")) {
      return { ...React, useEffect() {}, useRef: (current) => ({ current }) };
    }
    if (name === "./SideBar") return ({ mainLayout }) => mainLayout.sidebar && element("aside", null, "Sidebar");
    if (name === "./LeftPart") return ({ mainLayout }) => mainLayout.leftpart && element("aside", null, "Chat list");
    if (name === "../call/CallTestPanel") return () => element("aside", null, "Development call controls");
    if (name === "@/components/call/CallHistoryPanel") return () => element("div", null, "Call history panel");
    return original.call(this, name, parent, ...args);
  });
  const Layout = require("../frontend/src/components/main/MainLayout.tsx").default;
  const Calls = require("../frontend/src/app/(main)/calls/page.tsx").default;
  const Interface = require("../frontend/src/components/call/AudioCallInterface.tsx").default;
  const VoiceButton = require("../frontend/src/components/call/ConversationAudioCallButton.tsx").default;
  const previousEnv = process.env.NODE_ENV;
  t.after(() => {
    if (previousEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = previousEnv;
  });
  process.env.NODE_ENV = "production";
  const render = (child) => renderToStaticMarkup(element(Layout, null, child));
  const desktop = render(element(Calls));
  assert.match(desktop, /Sidebar.*Chat list.*<section[^>]+overflow-hidden[^>]*><div>Call history panel/);
  assert.match(desktop, /aria-label="Audio call"/);
  assert.doesNotMatch(desktop, /Development call controls/);
  state.layout.screenSize.width = 768;
  const tablet = render(element(Calls));
  assert.doesNotMatch(tablet, /Sidebar/);
  assert.match(tablet, /Chat list.*Call history panel/);
  state.layout.screenSize.width = 0;
  const mobile = render(element(Calls));
  assert.match(mobile, /h-dvh max-h-dvh/);
  assert.doesNotMatch(mobile, /Sidebar|Chat list/);
  assert.match(mobile, /aria-label="Audio call".*Call history panel/);
  pathname = "/c=contact";
  state.chat.rightPartActive = true;
  const conversation = render(element("section", null, "Selected conversation"));
  assert.match(conversation, /aria-label="Audio call".*Selected conversation/);
  assert.doesNotMatch(conversation, /Chat list|Call history panel/);
  pathname = "/";
  state.chat.rightPartActive = false;
  assert.match(render(null), /Chat list/);
  assert.equal(state.call.status, "connected");
  process.env.NODE_ENV = "development";
  assert.match(render(null), /Development call controls/);
  process.env.NODE_ENV = "production";

  const view = () => renderToStaticMarkup(element(Interface));
  const press = (node, label) => {
    if (!React.isValidElement(node)) return false;
    const children = React.Children.toArray(node.props.children);
    if (node.props.onClick && children.includes(label) && !node.props.disabled) {
      node.props.onClick();
      return true;
    }
    return children.some((child) => press(child, label));
  };
  Object.assign(state.call, { status: "ringing", direction: "incoming", callerId: id(20) });
  state.chat.Contacts = [{ _id: id(20), name: "Known caller", pic: "/avatar.png" }];
  assert.match(view(), /Known caller.*Incoming audio call.*Decline.*Accept/);
  assert.ok(press(Interface(), "Accept"));
  assert.ok(press(Interface(), "Decline"));
  Object.assign(state.call, { isRequestingMedia: true });
  assert.match(view(), /Answering/);
  assert.match(view(), /disabled=""[^>]*>[^]*Accept/);
  assert.equal(press(Interface(), "Accept"), false);
  Object.assign(state.call, { isRequestingMedia: false, error: "Microphone permission denied" });
  assert.match(view(), /Microphone permission denied/);
  Object.assign(state.call, { status: "cancelled" });
  assert.equal(view(), "");
  Object.assign(state.call, { direction: "outgoing", status: "initiating", error: null });
  assert.match(view(), /Calling.*Cancel/);
  assert.ok(press(Interface(), "Cancel"));
  Object.assign(state.call, { status: "ringing" });
  assert.match(view(), /Ringing.*Cancel/);
  Object.assign(state.call, { status: "connecting" });
  assert.match(view(), /Connecting.*End call/);
  Object.assign(state.call, { status: "connected", isMuted: true, connectedAt: new Date(Date.now() - 10_000).toISOString() });
  assert.match(view(), /Connected.*Call duration.*00:1[01].*Unmute.*End call/);
  assert.ok(press(Interface(), "Unmute"));
  assert.ok(press(Interface(), "End call"));
  Object.assign(state.call, { signalingStatus: "reconnecting", mediaConnectionState: "connected", iceConnectionState: "connected" });
  assert.match(view(), /Reconnecting.*Call duration.*Unmute.*End call/);
  assert.match(view(), /Audio is still connected/);
  assert.match(renderToStaticMarkup(element(VoiceButton, { receiverId: id(20) })), /disabled=""/);
  Object.assign(state.call, { status: "ended" });
  assert.equal(view(), "");
  assert.doesNotMatch(renderToStaticMarkup(element(VoiceButton, { receiverId: id(20) })), /disabled=""/);
  VoiceButton({ receiverId: id(20) }).props.onClick();
  assert.deepEqual(dispatched.map(({ type }) => type), [
    "call/accept", "call/reject", "call/cancel", "call/toggleMute", "call/end", "call/initiate",
  ]);
  assert.deepEqual(dispatched.at(-1), initiateCall({ receiverId: id(20), type: "audio" }));
});
