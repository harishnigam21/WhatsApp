"use strict";

const assert = require("node:assert/strict");
const Module = require("node:module");
const { test } = require("node:test");
const { deferred, fakeClock } = require("./support.cjs");
const {
  IceConfigurationService,
  isIceAuthenticationError,
} = require("../frontend/src/services/webrtc/IceConfigurationService.ts");

const icePath = "/api/proxy/api/call/ice-servers";
const stun = { urls: ["stun:stun.l.google.com:19302"] };
const turnBody = (id = "alice", expiresAt = Math.floor(Date.now() / 1000) + 3600) => ({
  success: true,
  iceServers: [stun, {
    urls: ["turn:turn.example.com:3478?transport=udp", "turns:turn.example.com:5349?transport=tcp"],
    username: `${expiresAt}:${id}`,
    credential: "/2QzgP9f0FtKNUxdILJctLwACBE=",
  }],
  expiresAt,
});

function setup(t) {
  const clock = fakeClock(t);
  const service = new IceConfigurationService();
  service.setUser("alice");
  return { clock, service };
}

test("valid ICE configuration is fetched with cookies, shared in flight, and refreshed at the margin", async (t) => {
  const { service, clock } = setup(t);
  const response = deferred();
  let requests = 0;
  const fetch = t.mock.method(global, "fetch", async (path, options) => {
    assert.equal(path, icePath);
    assert.equal(options.credentials, "include");
    assert.equal(options.cache, "no-store");
    return ++requests === 1 ? response.promise : Response.json(turnBody());
  });
  const first = service.get();
  const second = service.get({ requireTurn: true });
  assert.equal(fetch.mock.callCount(), 1);
  const body = turnBody();
  response.resolve(Response.json(body));
  const expected = { iceServers: body.iceServers, expiresAt: body.expiresAt, source: "turn" };
  assert.deepEqual(await first, expected);
  assert.deepEqual(await second, expected);
  await clock.advance(3_479_999);
  assert.equal((await service.get()).expiresAt, body.expiresAt);
  assert.equal(fetch.mock.callCount(), 1);
  await clock.advance(1);
  assert.ok((await service.get()).expiresAt > body.expiresAt);
  await clock.advance(3_601_000);
  assert.ok((await service.get()).expiresAt > Math.floor(Date.now() / 1000) + 120);
  assert.equal(fetch.mock.callCount(), 3);
});

test("STUN-only responses are cached for five minutes and cannot satisfy forced relay", async (t) => {
  const { service, clock } = setup(t);
  const fetch = t.mock.method(global, "fetch", async () =>
    Response.json({ success: true, iceServers: [stun], expiresAt: null }));
  const expected = { iceServers: [stun], expiresAt: null, source: "stun" };
  assert.deepEqual(await service.get(), expected);
  await assert.rejects(service.get({ requireTurn: true }), /Forced TURN/);
  await clock.advance(299_999);
  assert.deepEqual(await service.get(), expected);
  assert.equal(fetch.mock.callCount(), 1);
  await clock.advance(1);
  assert.deepEqual(await service.get(), expected);
  assert.equal(fetch.mock.callCount(), 2);
});

test("malformed, rate-limited, unavailable, network and timed-out ICE responses fall back only for normal calls", async (t) => {
  const { service, clock } = setup(t);
  const body = turnBody();
  const malformed = [
    { ...body, expiresAt: 1 },
    { ...body, expiresAt: null },
    { ...body, iceServers: [] },
    { ...body, iceServers: [{ ...body.iceServers[1], urls: ["turn:turn.example.com:99999?transport=udp"] }] },
    { ...body, iceServers: [{ ...body.iceServers[1], credential: "invalid" }] },
  ];
  const fallback = { iceServers: [stun], expiresAt: null, source: "fallback" };
  const responses = [
    ...malformed.map((value) => async () => Response.json(value)),
    async () => new Response("<html>"),
    async () => new Response(null, { status: 429 }),
    async () => new Response(null, { status: 503 }),
    async () => { throw new Error("network down"); },
  ];
  let reply;
  t.mock.method(global, "fetch", (url, options) => reply(options.signal));
  for (const response of responses) {
    reply = response;
    assert.deepEqual(await service.get(), fallback);
    await assert.rejects(service.get({ requireTurn: true }), /Forced TURN/);
  }
  reply = (signal) => new Promise((_resolve, reject) => {
    signal.addEventListener("abort", () => reject(signal.reason), { once: true });
  });
  const request = service.get();
  await clock.advance(5_000);
  assert.deepEqual(await request, fallback);
  assert.equal(clock.size, 0);
});

test("ICE requests reuse access-cookie refresh once and never fall back on authorization failures", async (t) => {
  const { service } = setup(t);
  const expired = () => Response.json({ issue: "token expired" }, { status: 401 });
  const ok = () => Response.json(turnBody());
  let responses = [expired, () => Response.json({ actk: "fixture" }), ok];
  const paths = [];
  t.mock.method(global, "fetch", async (path, options) => {
    paths.push(path);
    assert.equal(options.credentials, "include");
    return responses.shift()();
  });
  assert.equal((await service.get()).source, "turn");
  assert.equal(paths[0], icePath);
  assert.match(paths[1], /\/api\/auth\/refresh$/);
  assert.equal(paths[2], icePath);
  service.setUser(null);
  service.setUser("alice");
  responses = [expired, () => Response.json({ actk: "fixture" }), expired];
  await assert.rejects(service.get(), isIceAuthenticationError);
  assert.equal(paths.length, 6);
  responses = [expired, () => new Response(null, { status: 403 })];
  await assert.rejects(service.get(), isIceAuthenticationError);
  responses = [() => new Response(null, { status: 403 })];
  await assert.rejects(service.get(), isIceAuthenticationError);
  responses = [() => Response.json(turnBody("other-account"))];
  await assert.rejects(service.get(), isIceAuthenticationError);
});

test("logout and account changes abort old requests and fence late results", async (t) => {
  const { service, clock } = setup(t);
  const alice = deferred();
  let oldSignal;
  let requests = 0;
  const fetch = t.mock.method(global, "fetch", (_path, { signal }) => {
    if (++requests === 1) {
      oldSignal = signal;
      return alice.promise;
    }
    return Promise.resolve(Response.json(turnBody("bob")));
  });
  const old = assert.rejects(service.get(), /abort|cancel/i);
  service.setUser(null);
  assert.equal(oldSignal.aborted, true);
  assert.equal(clock.size, 0);
  await assert.rejects(service.get(), isIceAuthenticationError);
  service.setUser("bob");
  const current = await service.get();
  alice.resolve(Response.json(turnBody()));
  await old;
  assert.equal((await service.get()).iceServers[1].username, current.iceServers[1].username);
  assert.equal(fetch.mock.callCount(), 2);
});

test("the frontend proxy forwards the access cookie for the ICE endpoint and keeps it uncacheable", async (t) => {
  let accessToken = "access-fixture";
  const load = Module._load;
  t.mock.method(Module, "_load", function (request, parent, ...args) {
    if (request === "next/headers") {
      return { cookies: async () => ({ get: () => accessToken ? { value: accessToken } : undefined }) };
    }
    return load.call(this, request, parent, ...args);
  });
  const key = "NEXT_PUBLIC_BACKEND_HOST";
  const previous = process.env[key];
  process.env[key] = "https://backend.example.com";
  t.after(() => {
    if (previous === undefined) delete process.env[key];
    else process.env[key] = previous;
  });
  const fetch = t.mock.method(global, "fetch", async (url, options) => {
    assert.equal(url.origin, "https://backend.example.com");
    assert.equal(options.cache, "no-store");
    if (url.pathname === "/api/call/ice-servers") {
      assert.equal(options.headers.get("cookie"), "actk=access-fixture");
      assert.equal(options.headers.get("authorization"), null);
    } else {
      assert.equal(options.headers.get("cookie"), null);
      assert.equal(options.headers.get("authorization"), "Bearer access-fixture");
    }
    return Response.json({ success: true });
  });
  const { GET } = require("../frontend/src/app/api/proxy/[...path]/route.ts");
  const proxy = (path) => GET(
    {
      method: "GET", headers: new Headers(),
      nextUrl: new URL("https://frontend.example.com/api/proxy/" + path.join("/")),
    },
    { params: Promise.resolve({ path }) },
  );
  const path = ["api", "call", "ice-servers"];
  assert.equal((await proxy(path)).headers.get("cache-control"), "no-store");
  assert.equal((await proxy(["api", "chat"])).status, 200);
  accessToken = undefined;
  const unauthenticated = await proxy(path);
  assert.equal(unauthenticated.status, 401);
  assert.equal(unauthenticated.headers.get("cache-control"), "no-store");
  assert.equal(fetch.mock.callCount(), 2);
});
