"use strict";

const assert = require("node:assert/strict");
const Module = require("node:module");
const { test } = require("node:test");
require("./support.cjs");

test("logout revokes only the supplied refresh token and clears both cookies", async (t) => {
  const updates = [];
  const load = Module._load;
  t.mock.method(Module, "_load", function (name, parent, ...args) {
    if (parent?.filename.endsWith("controllers/Auth.ts") || parent?.filename.endsWith("controllers\\Auth.ts")) {
      if (name === "../models/User") return { updateOne: async (...args) => { updates.push(args); } };
      if (["../utils/twilio", "../config/redis_connect", "../utils/firebase", "firebase-admin/auth"].includes(name)) return {};
    }
    return load.call(this, name, parent, ...args);
  });
  const { handleLogout } = require("../backend/controllers/Auth.ts");
  const cookies = [];
  const result = {
    set() { return this; },
    clearCookie(name) { cookies.push(name); },
    status(code) { this.code = code; return this; },
    json(body) { return body; },
  };
  const request = { cookies: { jwt: "user.session.token" }, get: () => undefined };
  await handleLogout(request, result);
  assert.equal(result.code, 403);
  assert.deepEqual(updates, []);
  assert.deepEqual(cookies, []);
  const response = await handleLogout({ ...request, get: () => "1" }, result);
  assert.deepEqual(response, { success: true });
  assert.deepEqual(updates, [[{ refreshToken: "user.session.token" }, { $unset: { refreshToken: "" } }]]);
  assert.deepEqual(cookies, ["jwt", "actk"]);
});

test("logout proxy forwards only the refresh cookie and returns the browser expiry cookies", async (t) => {
  const originalHost = process.env.NEXT_PUBLIC_BACKEND_HOST;
  process.env.NEXT_PUBLIC_BACKEND_HOST = "https://backend.example.test";
  t.after(() => {
    if (originalHost === undefined) delete process.env.NEXT_PUBLIC_BACKEND_HOST;
    else process.env.NEXT_PUBLIC_BACKEND_HOST = originalHost;
  });
  const load = Module._load;
  t.mock.method(Module, "_load", function (name, parent, ...args) {
    if (name === "next/headers") return { cookies: async () => new Map([
      ["actk", { value: "access.secret" }], ["jwt", { value: "refresh.secret" }], ["other", { value: "unrelated" }],
    ]) };
    if (name === "next/server") return {};
    return load.call(this, name, parent, ...args);
  });
  const { POST } = require("../frontend/src/app/api/proxy/[...path]/route.ts");
  const upstreamHeaders = new Headers();
  upstreamHeaders.append("Set-Cookie", "jwt=; Max-Age=0; Path=/");
  upstreamHeaders.append("Set-Cookie", "actk=; Max-Age=0; Path=/");
  const fetch = t.mock.method(globalThis, "fetch", async (_url, options) => {
    assert.equal(options.headers.get("Cookie"), "jwt=refresh.secret");
    assert.equal(options.headers.get("Authorization"), null);
    assert.equal(options.headers.get("X-Chat-Session-End"), "1");
    return new Response(null, { headers: upstreamHeaders });
  });
  const request = {
    method: "POST",
    headers: new Headers(),
    nextUrl: new URL("https://frontend.example.test/api/proxy/api/auth/logout"),
    arrayBuffer: async () => new ArrayBuffer(0),
  };
  const context = { params: Promise.resolve({ path: ["api", "auth", "logout"] }) };
  assert.equal((await POST(request, context)).status, 403);
  assert.equal(fetch.mock.callCount(), 0);
  request.headers.set("X-Chat-Session-End", "1");
  const response = await POST(request, context);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("Cache-Control"), "no-store");
  assert.deepEqual(response.headers.getSetCookie(), upstreamHeaders.getSetCookie());
});
