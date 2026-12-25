import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const migration = readFileSync(new URL("../migrations/0006_orchestrator_plan_state.sql", import.meta.url), "utf8");

test("0006 adds owner-scoped durable orchestration plan metadata", () => {
  assert.match(migration, /CREATE TABLE IF NOT EXISTS orchestrator_plans/i);
  assert.match(migration, /owner_id TEXT NOT NULL/i);
  assert.match(migration, /project_id TEXT NOT NULL/i);
  assert.match(migration, /UNIQUE\s*\(owner_id,\s*idempotency_key\)/i);
  assert.match(migration, /plan_json TEXT NOT NULL/i);
});

test("0006 stores task dependencies, queue linkage and evidence-backed outcomes", () => {
  assert.match(migration, /CREATE TABLE IF NOT EXISTS orchestrator_plan_tasks/i);
  assert.match(migration, /depends_on_json TEXT NOT NULL/i);
  assert.match(migration, /agent_task_id TEXT/i);
  assert.match(migration, /workflow_run_id TEXT/i);
  assert.match(migration, /result_json TEXT/i);
  assert.match(migration, /FOREIGN KEY \(agent_task_id\) REFERENCES agent_tasks\(id\)/i);
  assert.match(migration, /FOREIGN KEY \(workflow_run_id\) REFERENCES workflow_runs\(id\)/i);
});

test("0006 uses bounded states and indexes without altering existing queue tables", () => {
  assert.match(migration, /CHECK \(state IN \('pending', 'queued', 'running', 'succeeded', 'failed', 'blocked', 'cancelled'\)\)/i);
  assert.match(migration, /CREATE INDEX IF NOT EXISTS idx_orchestrator_plan_tasks_state/i);
  assert.doesNotMatch(migration, /ALTER\s+TABLE\s+(agent_tasks|workflow_runs)/i);
  assert.match(migration, /DO NOT apply/i);
});
