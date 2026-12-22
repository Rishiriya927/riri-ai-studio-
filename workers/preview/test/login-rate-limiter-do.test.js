import test from "node:test";
import assert from "node:assert/strict";
import { OwnerLoginRateLimiter } from "../src/auth/login-rate-limiter-do.js";

function makeState() {
  const values = new Map();
  return {
    storage: {
      async get(key) { return values.get(key); },
      async put(key, value) { values.set(key, structuredClone(value)); },
      async transaction(fn) {
        const snapshot = new Map(values);
        const tx = {
          async get(key) { return snapshot.get(key); },
          async put(key, value) { snapshot.set(key, structuredClone(value)); }
        };
        const result = await fn(tx);
        values.clear();
        for (const [key, value] of snapshot) values.set(key, value);
        return result;
      }
    }
  };
}

async function send(object, payload, method = "POST") {
  const request = new Request("https://do.internal/limit", {
    method,
    headers: { "Content-Type": "application/json" },
    body: method === "POST" ? JSON.stringify(payload) : undefined
  });
  const response = await object.fetch(request);
  return { status: response.status, body: await response.json() };
}

test("requires POST and validates limiter action and opaque key", async () => {
  const object = new OwnerLoginRateLimiter(makeState());
  assert.equal((await send(object, {}, "GET")).status, 405);
  assert.equal((await send(object, { key: "short", action: "check" })).status, 400);
  assert.equal((await send(object, { key: "account-key-123", action: "unknown" })).status, 400);
});

test("allows five tries at most, then locks the account key", async () => {
  const object = new OwnerLoginRateLimiter(makeState());
  const key = "opaque-account-key-123";
  for (let i = 0; i < 4; i++) {
    const result = await send(object, { key, action: "failure", now: 10000 + i * 1000 });
    assert.equal(result.body.allowed, true);
  }
  const fifth = await send(object, { key, action: "failure", now: 15000 });
  assert.equal(fifth.body.allowed, false);
  const blocked = await send(object, { key, action: "check", now: 16000 });
  assert.equal(blocked.body.allowed, false);
  assert.equal(blocked.body.reason, "locked");
});

test("success clears failures and expired lockouts can retry", async () => {
  const object = new OwnerLoginRateLimiter(makeState());
  const key = "opaque-account-key-456";
  for (let i = 0; i < 5; i++) await send(object, { key, action: "failure", now: 10000 + i * 1000 });
  const blocked = await send(object, { key, action: "check", now: 20000 });
  assert.equal(blocked.body.allowed, false);
  const expired = await send(object, { key, action: "check", now: 1000000 });
  assert.equal(expired.body.allowed, true);
  await send(object, { key, action: "failure", now: 1001000 });
  await send(object, { key, action: "success", now: 1002000 });
  const cleared = await send(object, { key, action: "check", now: 1003000 });
  assert.equal(cleared.body.allowed, true);
});
