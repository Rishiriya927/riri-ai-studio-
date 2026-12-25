import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const legacyMigration = readFileSync(new URL("../migrations/0002_agent_task_leases.sql", import.meta.url), "utf8");
const canonicalMigration = readFileSync(new URL("../migrations/0004_task_leases.sql", import.meta.url), "utf8");

test("legacy 0002 lease migration remains a no-op to prevent duplicate column DDL", () => {
  assert.doesNotMatch(legacyMigration, /\\bALTER\\s+TABLE\\s+agent_tasks\\s+ADD\\s+COLUMN\\b/i);
  assert.doesNotMatch(legacyMigration, /\\bCREATE\\s+(?:UNIQUE\\s+)?INDEX\\b/i);
  assert.match(legacyMigration, /0004_task_leases\\.sql/);
});

test("0004 is the single canonical source for lease columns and indexes", () => {
  for (const column of ["attempt_count", "claim_token", "lease_expires_at"]) {
    assert.match(canonicalMigration, new RegExp("ADD\\s+COLUMN\\s+" + column + "\\b", "i"));
  }
  assert.match(canonicalMigration, /CREATE\\s+UNIQUE\\s+INDEX\\s+idx_agent_tasks_claim_token/i);
  assert.match(canonicalMigration, /CREATE\\s+INDEX\\s+idx_agent_tasks_lease_recovery/i);
});
