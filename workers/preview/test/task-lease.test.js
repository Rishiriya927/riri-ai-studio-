import test from "node:test";
import assert from "node:assert/strict";
import {
  TASK_LEASE_POLICY,
  createTaskLease,
  canRecoverExpiredTask,
  canStartQueuedTask
} from "../src/agents/task-lease.js";

test("creates a bounded lease with an opaque unique claim token", () => {
  const lease = createTaskLease(1_000, 60_000);
  assert.match(lease.claimToken, /^[0-9a-f-]{36}$/i);
  assert.equal(lease.leaseExpiresAt, new Date(61_000).toISOString());
  assert.notEqual(lease.claimToken, createTaskLease(1_000, 60_000).claimToken);
});

test("rejects invalid clocks and lease durations", () => {
  assert.throws(() => createTaskLease(Number.NaN), /invalid_lease_clock/);
  assert.throws(() => createTaskLease(1_000, 999), /invalid_lease_duration/);
  assert.throws(() => createTaskLease(1_000, 900_001), /invalid_lease_duration/);
});

test("only recovers expired running tasks below the attempt ceiling", () => {
  const base = { status: "running", attempt_count: 1, lease_expires_at: "2026-12-22T10:00:00.000Z" };
  const now = Date.parse("2026-12-22T10:01:00.000Z");
  assert.equal(canRecoverExpiredTask(base, now), true);
  assert.equal(canRecoverExpiredTask(base, now - 120_000), false);
  assert.equal(canRecoverExpiredTask({ ...base, status: "queued" }, now), false);
  assert.equal(canRecoverExpiredTask({ ...base, attempt_count: TASK_LEASE_POLICY.maxAttempts }, now), false);
  assert.equal(canRecoverExpiredTask({ ...base, lease_expires_at: "invalid" }, now), false);
});

test("queued tasks may start only below the attempt ceiling", () => {
  assert.equal(canStartQueuedTask({ status: "queued", attempt_count: 0 }), true);
  assert.equal(canStartQueuedTask({ status: "running", attempt_count: 0 }), false);
  assert.equal(canStartQueuedTask({ status: "queued", attempt_count: 3 }), false);
  assert.equal(canStartQueuedTask({ status: "queued", attempt_count: -1 }), false);
});
