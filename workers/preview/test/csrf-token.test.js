import test from "node:test";
import assert from "node:assert/strict";
import { createSessionCsrfToken, verifySessionCsrfToken } from "../src/auth/csrf-token.js";

const KEY = "test-only-hmac-key-long-enough-for-tests";
const COOKIE_A = "__Host-riri6_session=" + "A".repeat(43);
const COOKIE_B = "__Host-riri6_session=" + "B".repeat(43);

test("CSRF token is deterministic for a session and bound to its opaque cookie token", async () => {
  const env = { OWNER_RATE_LIMIT_KEY: KEY };
  const tokenA = await createSessionCsrfToken(env, COOKIE_A);
  assert.match(tokenA, /^[A-Za-z0-9_-]{43}$/);
  assert.equal(await createSessionCsrfToken(env, COOKIE_A), tokenA);
  assert.notEqual(await createSessionCsrfToken(env, COOKIE_B), tokenA);
  assert.equal(await verifySessionCsrfToken(env, COOKIE_A, tokenA), true);
  assert.equal(await verifySessionCsrfToken(env, COOKIE_B, tokenA), false);
});

test("CSRF token generation fails closed for missing or malformed sessions and weak keys", async () => {
  assert.equal(await createSessionCsrfToken({ OWNER_RATE_LIMIT_KEY: KEY }, null), null);
  assert.equal(await createSessionCsrfToken({ OWNER_RATE_LIMIT_KEY: KEY }, "__Host-riri6_session=bad"), null);
  assert.equal(await createSessionCsrfToken({ OWNER_RATE_LIMIT_KEY: "weak" }, COOKIE_A), null);
  assert.equal(await verifySessionCsrfToken({ OWNER_RATE_LIMIT_KEY: KEY }, COOKIE_A, "wrong"), false);
});
