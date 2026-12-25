import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const migration = readFileSync(new URL("../migrations/0007_workflow_idempotency.sql", import.meta.url), "utf8");

test("0007 enforces unique non-empty workflow idempotency keys", () => {
  assert.match(migration, /CREATE UNIQUE INDEX IF NOT EXISTS idx_workflow_runs_idempotency_key/i);
  assert.match(migration, /ON workflow_runs\s*\(idempotency_key\)/i);
  assert.match(migration, /WHERE idempotency_key IS NOT NULL AND idempotency_key <> ''/i);
});

test("0007 is additive and does not rewrite existing workflow rows", () => {
  assert.doesNotMatch(migration, /DELETE\s+FROM|UPDATE\s+workflow_runs|DROP\s+TABLE/i);
  assert.match(migration, /Do NOT apply to staging or production/i);
  assert.match(migration, /fails closed if existing/i);
});
