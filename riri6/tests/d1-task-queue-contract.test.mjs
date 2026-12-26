import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const source = readFileSync(fileURLToPath(new URL("../packages/task-queue/src/d1-task-queue.ts", import.meta.url)), "utf8");
const migration = readFileSync(fileURLToPath(new URL("../database/migrations/0015_agent_task_durable_leases.sql", import.meta.url)), "utf8");

test("durable queue schema adds bounded retries, claim leases and recovery indexes", () => {
  for (const field of ["attempt_count", "max_attempts", "claim_token", "lease_expires_at", "last_error", "started_at", "completed_at"]) assert.match(migration, new RegExp("ADD COLUMN " + field));
  assert.match(migration, /idx_agent_tasks_durable_claim/);
  assert.match(migration, /idx_agent_tasks_expired_lease/);
});

test("claims are atomic, project-scoped, agent-allowlisted and audited", () => {
  assert.match(source, /UPDATE agent_tasks[\s\S]*WHERE id=\([\s\S]*status='queued'[\s\S]*project_id=\?/);
  assert.match(source, /agent_id IN/);
  assert.match(source, /attempt_count < max_attempts/);
  assert.match(source, /task\.claimed/);
});

test("completion requires the exact live lease and writes a conditional audit", () => {
  assert.match(source, /claim_token=\? AND lease_expires_at>\?/);
  assert.match(source, /task\.completed/);
  assert.match(source, /WHERE changes\(\)=1/);
});

test("failure retries are bounded and sanitized; expired leases are recoverable", () => {
  assert.match(source, /attempt_count < max_attempts/);
  assert.match(source, /replace\(\/\[\^a-z0-9_\.\-\]/i);
  assert.match(source, /lease_expired/);
  assert.match(source, /lease_expires_at<=\?/);
});

test("queue enforces a small bounded lease and result size", () => {
  assert.match(source, /leaseMs > 15 \* 60_000/);
  assert.match(source, /256_000/);
});
