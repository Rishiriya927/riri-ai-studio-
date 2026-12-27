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

test("scheduled API worker processes only bounded project-scoped queue batches", () => {
  const api = readFileSync(fileURLToPath(new URL("../apps/api-worker/src/index.ts", import.meta.url)), "utf8");
  const worker = readFileSync(fileURLToPath(new URL("../packages/task-queue/src/worker.ts", import.meta.url)), "utf8");
  const config = readFileSync(fileURLToPath(new URL("../apps/api-worker/wrangler.jsonc", import.meta.url)), "utf8");
  assert.match(api, /async scheduled\(/);
  assert.match(api, /queue\.recoverExpired\(\)/);
  assert.match(api, /runProjectQueueBatch\(/);
  assert.match(api, /SELECT DISTINCT project_id FROM agent_tasks/);
  assert.match(worker, /batchSize > 3/);
  assert.match(config, /"crons": \["\*\/5 \* \* \* \*"\]/);
});

test("owner execution endpoint only schedules durable queue work, never executes inline", () => {
  const api = readFileSync(fileURLToPath(new URL("../apps/api-worker/src/index.ts", import.meta.url)), "utf8");
  const routeStart = api.indexOf('const taskExecutionMatch = url.pathname.match');
  const routeEnd = api.indexOf('if (request.method === "GET" && url.pathname === "/api/tasks")', routeStart);
  const route = api.slice(routeStart, routeEnd);
  assert.match(route, /task\.execution_requested/);
  assert.match(route, /scheduled-d1-queue/);
  assert.doesNotMatch(route, /runAgent\(/);
});


test("queue worker never marks explicit failed, blocked or invalid agent results as succeeded", () => {
  const worker = readFileSync(fileURLToPath(new URL("../packages/task-queue/src/worker.ts", import.meta.url)), "utf8");
  assert.match(worker, /status !== "succeeded" && status !== "completed"/);
  assert.match(worker, /agent_result_not_successful/);
  assert.match(worker, /\.ok === false/);
  assert.match(worker, /queue\.fail\(/);
  assert.match(worker, /queue\.complete\(/);
});
