import test from "node:test";
import assert from "node:assert/strict";
import { handleOwnerAuth } from "../src/auth/owner-auth.js";

const ORIGIN = "https://rishiriya927.github.io";
const COOKIE = "__Host-riri6_session=" + "A".repeat(43);

function env() {
  return {
    OWNER_ID: "ri6-owner",
    RIRI6_APP_ORIGIN: ORIGIN,
    RIRI6_DB: {
      prepare() {
        return { bind() { return this; }, async first() { return null; } };
      }
    }
  };
}

function request(headers = {}) {
  return new Request("https://preview.example/api/auth/session", {
    method: "GET",
    headers: { Cookie: COOKIE, ...headers }
  });
}

test("session inspection rejects an untrusted Origin before reading session state", async () => {
  const response = await handleOwnerAuth(request({ Origin: "https://attacker.example" }), env());
  assert.equal(response.status, 403);
  assert.deepEqual(await response.json(), { ok: false, error: "origin_not_allowed" });
});

test("session inspection rejects requests without Origin or Referer", async () => {
  const response = await handleOwnerAuth(request(), env());
  assert.equal(response.status, 403);
  assert.deepEqual(await response.json(), { ok: false, error: "origin_not_allowed" });
});

test("session inspection accepts an exact same-origin Referer when browsers omit Origin", async () => {
  const response = await handleOwnerAuth(request({ Referer: ORIGIN + "/dashboard" }), env());
  assert.equal(response.status, 401);
  assert.deepEqual(await response.json(), { ok: false, authenticated: false });
});

test("session inspection rejects a mismatched Referer even when Origin is trusted", async () => {
  const response = await handleOwnerAuth(request({
    Origin: ORIGIN,
    Referer: "https://attacker.example/dashboard"
  }), env());
  assert.equal(response.status, 403);
  assert.deepEqual(await response.json(), { ok: false, error: "origin_not_allowed" });
});
