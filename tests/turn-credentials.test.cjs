"use strict";

const assert = require("node:assert/strict");
const Module = require("node:module");
const { test } = require("node:test");
require("./support.cjs");

const express = require("../backend/node_modules/express");
const cookieParser = require("../backend/node_modules/cookie-parser");
const jwt = require("../backend/node_modules/jsonwebtoken");
const { readTurnConfig } = require("../backend/config/turn.ts");
const { generateTurnCredentials } = require("../backend/utils/turnCredentials.ts");
const { callRateLimits } = require("../backend/socket/services/callRateLimiter.ts");

const turnEnv = {
  TURN_ENABLED: "true",
  TURN_HOST: "turn.example.com",
  TURN_PORT: "3478",
  TURN_TLS_PORT: "5349",
  TURN_SHARED_SECRET: "test-only-turn-secret",
  TURN_CREDENTIAL_TTL_SECONDS: "3600",
};
const fixedNow = 1_800_000_000_999;
const aliceCredential = "/2QzgP9f0FtKNUxdILJctLwACBE=";

test("TURN credentials sign the expiry and user ID with HMAC-SHA1 Base64", () => {
  const issue = (id) => generateTurnCredentials(id, turnEnv.TURN_SHARED_SECRET, 3600, fixedNow);
  const alice = issue("alice");
  assert.deepEqual(alice, {
    expiresAt: 1_800_003_600,
    username: "1800003600:alice",
    credential: aliceCredential,
  });
  assert.deepEqual(issue("alice"), alice);
  assert.equal(issue("bob").username, "1800003600:bob");
  assert.notEqual(issue("bob").credential, alice.credential);
});

test("TURN configuration validates required fields and disables by default", () => {
  assert.deepEqual(readTurnConfig({}), { status: "disabled" });
  assert.deepEqual(readTurnConfig({ TURN_ENABLED: "false" }), { status: "disabled" });
  assert.equal(readTurnConfig(turnEnv).status, "enabled");
  const invalidValues = {
    TURN_ENABLED: ["yes"],
    TURN_HOST: [undefined, "turn:example.com", "example.com/path"],
    TURN_PORT: [undefined, "0", "65536", "3478.5"],
    TURN_TLS_PORT: [undefined, "invalid"],
    TURN_SHARED_SECRET: [undefined, "", "  "],
    TURN_CREDENTIAL_TTL_SECONDS: [undefined, "0", "-1", "1.5", "9007199254740992"],
  };
  for (const [key, values] of Object.entries(invalidValues)) {
    for (const value of values) {
      assert.deepEqual(readTurnConfig({ ...turnEnv, [key]: value }), { status: "invalid" }, key);
    }
  }
});

test("ICE server API authenticates cookies, issues credentials and limits each user", async (t) => {
  const jwtKey = "test-only-jwt-key";
  const previousJwtKey = process.env.ACCESS_TOKEN_KEY;
  process.env.ACCESS_TOKEN_KEY = jwtKey;
  t.after(() => {
    if (previousJwtKey === undefined) delete process.env.ACCESS_TOKEN_KEY;
    else process.env.ACCESS_TOKEN_KEY = previousJwtKey;
  });
  t.mock.method(Date, "now", () => fixedNow);
  let rateTime = 0;
  t.mock.method(performance, "now", () => rateTime);

  let config = readTurnConfig(turnEnv);
  let cacheWrites = 0;
  const load = Module._load;
  t.mock.method(Module, "_load", function (request, parent, ...rest) {
    if (parent?.filename.endsWith("Call.ts") && request === "../envConfig") {
      return { turnConfig: config };
    }
    if (parent?.filename.endsWith("jwtVerifier.ts")) {
      if (request === "../../config/redis_connect") {
        return {
          get: async (key) => key.endsWith("-alice") ? JSON.stringify({ _id: "alice" }) : null,
          set: async () => { cacheWrites++; },
        };
      }
      if (request === "../../models/User") {
        return { findById: (id) => ({ lean: async () => id === "bob" ? { _id: id } : null }) };
      }
    }
    return load.call(this, request, parent, ...rest);
  });

  const app = express();
  app.use(cookieParser());
  const routePath = require.resolve("../backend/routes/Call.ts");
  app.use("/api/call", require(routePath).default);
  config = readTurnConfig({ TURN_ENABLED: "false" });
  delete require.cache[routePath];
  app.use("/disabled", require(routePath).default);
  config = readTurnConfig({ ...turnEnv, TURN_SHARED_SECRET: "" });
  delete require.cache[routePath];
  app.use("/invalid", require(routePath).default);

  const server = app.listen(0, "127.0.0.1");
  t.after(() => new Promise((resolve) => server.close(resolve)));
  await require("node:events").once(server, "listening");

  const signed = (id) => jwt.sign({ id }, jwtKey, { expiresIn: "1h" });
  const get = async (path, token, extraHeaders) => {
    const headers = { ...extraHeaders };
    if (token) headers.cookie = `actk=${token}`;
    const response = await fetch(`http://127.0.0.1:${server.address().port}${path}`, { headers });
    assert.equal(response.headers.get("cache-control"), "no-store");
    const body = await response.text();
    assert.equal(body.includes(turnEnv.TURN_SHARED_SECRET), false);
    assert.equal(body.includes("sharedSecret"), false);
    return { status: response.status, body: JSON.parse(body) };
  };
  const endpoint = "/api/call/ice-servers";
  const alice = signed("alice");
  const bob = signed("bob");
  assert.equal((await get(endpoint)).status, 401);
  assert.equal((await get(endpoint, null, { authorization: `Bearer ${alice}` })).status, 401);
  assert.equal((await get(endpoint, jwt.sign({ id: "alice" }, "wrong-key"))).status, 403);
  assert.equal((await get(endpoint, jwt.sign({ id: "alice" }, jwtKey, { expiresIn: -1 }))).status, 401);
  assert.equal((await get(endpoint, signed("deleted"))).status, 404);
  assert.deepEqual(
    await get(`${endpoint}?userId=bob&ttlSeconds=1&host=ignored.example&sharedSecret=ignored`, alice),
    {
      status: 200,
      body: {
        success: true,
        iceServers: [
          { urls: ["stun:stun.l.google.com:19302"] },
          {
            urls: [
              "turn:turn.example.com:3478?transport=udp",
              "turn:turn.example.com:3478?transport=tcp",
              "turns:turn.example.com:5349?transport=tcp",
            ],
            username: "1800003600:alice",
            credential: aliceCredential,
          },
        ],
        expiresAt: 1_800_003_600,
      },
    },
  );
  for (let i = 1; i < callRateLimits.iceServers.limit; i++) {
    assert.equal((await get(endpoint, alice)).status, 200);
  }
  assert.equal((await get(endpoint, alice)).status, 429);
  const bobResponse = await get(endpoint, bob);
  assert.equal(bobResponse.status, 200);
  assert.equal(bobResponse.body.iceServers[1].username, "1800003600:bob");
  assert.notEqual(bobResponse.body.iceServers[1].credential, aliceCredential);
  rateTime += callRateLimits.iceServers.windowMs;
  assert.equal((await get(endpoint, alice)).status, 200);
  assert.deepEqual(await get("/disabled/ice-servers", alice), {
    status: 200,
    body: {
      success: true,
      iceServers: [{ urls: ["stun:stun.l.google.com:19302"] }],
      expiresAt: null,
    },
  });
  assert.deepEqual(await get("/invalid/ice-servers", alice), {
    status: 503,
    body: { success: false, message: "TURN configuration is invalid" },
  });
  assert.equal(cacheWrites, 0);
});
