import test from "node:test";
import assert from "node:assert/strict";
import { evaluateLoginAttempt, recordLoginFailure, recordLoginSuccess } from "../src/auth/login-policy.js";

test("allows attempts below the failure threshold", () => {
  const state = { failures: 2, windowStartedAt: 1000, lockedUntil: 0 };
  const result = evaluateLoginAttempt(state, 2000);
  assert.equal(result.allowed, true);
  assert.equal(result.state.failures, 2);
});

test("locks after the configured fifth failure", () => {
  let state = { failures: 0, windowStartedAt: 1000, lockedUntil: 0 };
  for (let i = 0; i < 4; i++) state = recordLoginFailure(state, 2000 + i * 1000).state;
  const fifth = recordLoginFailure(state, 7000);
  assert.equal(fifth.allowed, false);
  assert.equal(fifth.reason, "locked");
  assert.equal(fifth.state.lockedUntil, 907000);
});

test("blocks attempts during lockout and resets after expiry", () => {
  const locked = { failures: 5, windowStartedAt: 1000, lockedUntil: 907000 };
  assert.equal(evaluateLoginAttempt(locked, 8000).allowed, false);
  const expired = evaluateLoginAttempt(locked, 908000);
  assert.equal(expired.allowed, true);
  assert.deepEqual(expired.state, { failures: 0, windowStartedAt: 908000, lockedUntil: 0 });
});

test("resets an old failure window and clears state on success", () => {
  const old = { failures: 4, windowStartedAt: 1000, lockedUntil: 0 };
  const gate = evaluateLoginAttempt(old, 1000000);
  assert.equal(gate.state.failures, 0);
  assert.deepEqual(recordLoginSuccess(old, 1000000), { failures: 0, windowStartedAt: 1000000, lockedUntil: 0 });
});

test("rejects invalid policy settings and timestamps", () => {
  assert.throws(() => evaluateLoginAttempt({}, NaN), /invalid_now/);
  assert.throws(() => evaluateLoginAttempt({}, 1, { windowMs: 1, maxFailures: 0, lockoutMs: 1 }), /invalid_login_limits/);
});
