import test from "node:test";
import assert from "node:assert/strict";
import { recoverExpiredAgentTasks } from "../src/agents/task-lease-recovery.js";

const old = "2026-12-22T10:00:00.000Z";

function setup(rows, { updateChanges = 1 } = {}) {
  const calls = { queries: [], batches: [] };
  const db = {
    prepare(sql) {
      const entry = {
        sql,
        params: [],
        bind(...params) { this.params = params; return this; },
        async all() { calls.queries.push(this); return { results: rows }; }
      };
      return entry;
    },
    async batch(items) {
      calls.batches.push(items);
      return [
        { meta: { changes: updateChanges } },
        { meta: { changes: updateChanges } },
        { meta: { changes: updateChanges } }
      ];
    }
  };
  return { env: { RIRI6_DB: db }, calls };
}

test("requeues expired running tasks below retry ceiling and clears lease", async () => {
  const { env, calls } = setup([{ id: "task-1", claim_token: "claim-a", attempt_count: 2 }]);
  const result = await recoverExpiredAgentTasks(env, { nowMs: Date.parse("2026-12-22T10:01:00.000Z") });
  assert.equal(result.recovered, 1);
  assert.equal(result.exhausted, 0);
  const [taskUpdate, workflowUpdate, audit] = calls.batches[0];
  assert.match(taskUpdate.sql, /status=\?1, claim_token=NULL, lease_expires_at=NULL/);
  assert.equal(taskUpdate.params[0], "queued");
  assert.match(taskUpdate.sql, /claim_token=\?5/);
  assert.equal(workflowUpdate.params[0], "queued");
  assert.equal(audit.params[2], "agent_task_lease_requeued");
});

test("marks expired tasks failed after maximum attempts", async () => {
  const { env, calls } = setup([{ id: "task-2", claim_token: "claim-b", attempt_count: 3 }]);
  const result = await recoverExpiredAgentTasks(env, { nowMs: Date.parse("2026-12-22T10:01:00.000Z") });
  assert.equal(result.exhausted, 1);
  assert.equal(result.outcomes[0].state, "failed");
  assert.equal(calls.batches[0][0].params[0], "failed");
  assert.equal(calls.batches[0][1].params[1], "lease_attempt_limit_reached");
  assert.equal(calls.batches[0][2].params[2], "agent_task_lease_exhausted");
});

test("does not overwrite a task whose lease claim has changed", async () => {
  const { env, calls } = setup([{ id: "task-3", claim_token: "old-claim", attempt_count: 1 }], { updateChanges: 0 });
  const result = await recoverExpiredAgentTasks(env, { nowMs: Date.parse("2026-12-22T10:01:00.000Z") });
  assert.equal(result.unchanged, 1);
  assert.equal(result.outcomes[0].action, "claim_lost");
  assert.match(calls.batches[0][0].sql, /claim_token=\?5/);
});

test("uses a bounded candidate limit and handles empty recovery queues", async () => {
  const { env, calls } = setup([]);
  const result = await recoverExpiredAgentTasks(env, { nowMs: Date.parse("2026-12-22T10:01:00.000Z"), limit: 5000 });
  assert.equal(result.examined, 0);
  assert.equal(calls.queries[0].params[1], 100);
  assert.equal(calls.batches.length, 0);
});

test("rejects invalid recovery clock and missing database", async () => {
  await assert.rejects(() => recoverExpiredAgentTasks({}, {}), /database_binding_unavailable/);
  const { env } = setup([]);
  await assert.rejects(() => recoverExpiredAgentTasks(env, { nowMs: -1 }), /invalid_recovery_clock/);
});
