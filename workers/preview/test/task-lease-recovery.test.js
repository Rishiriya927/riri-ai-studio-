import test from "node:test";
import assert from "node:assert/strict";
import { recoverExpiredAgentTasks } from "../src/agents/task-lease-recovery.js";

function setup(rows, { updateChanges = 1, workflowChanges = updateChanges } = {}) {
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
        { meta: { changes: workflowChanges } },
        { meta: { changes: updateChanges === 1 && workflowChanges === 1 ? 1 : 0 } }
      ];
    }
  };
  return { env: { RIRI6_DB: db }, calls };
}

const nowMs = Date.parse("2026-12-22T10:01:00.000Z");
const expired = [{ id: "task-1", claim_token: "claim-a", attempt_count: 2 }];

test("requeues expired running tasks and fences workflow/audit writes to the exact task transition", async () => {
  const { env, calls } = setup(expired);
  const result = await recoverExpiredAgentTasks(env, { nowMs });
  assert.equal(result.recovered, 1);
  assert.equal(result.exhausted, 0);
  const [taskUpdate, workflowUpdate, audit] = calls.batches[0];
  assert.match(taskUpdate.sql, /claim_token=\?5/);
  assert.equal(taskUpdate.params[0], "queued");
  assert.match(workflowUpdate.sql, /lease_expires_at IS NULL AND updated_at=\?3/);
  assert.equal(workflowUpdate.params[0], "queued");
  assert.match(audit.sql, /updated_at=\?7/);
  assert.equal(audit.params[2], "agent_task_lease_requeued");
});

test("marks expired tasks failed after maximum attempts", async () => {
  const { env, calls } = setup([{ id: "task-2", claim_token: "claim-b", attempt_count: 3 }]);
  const result = await recoverExpiredAgentTasks(env, { nowMs });
  assert.equal(result.exhausted, 1);
  assert.equal(result.outcomes[0].state, "failed");
  assert.equal(calls.batches[0][0].params[0], "failed");
  assert.equal(calls.batches[0][1].params[1], "lease_attempt_limit_reached");
  assert.equal(calls.batches[0][2].params[2], "agent_task_lease_exhausted");
});

test("does not overwrite a task whose lease claim has changed", async () => {
  const { env, calls } = setup([{ id: "task-3", claim_token: "old-claim", attempt_count: 1 }], { updateChanges: 0 });
  const result = await recoverExpiredAgentTasks(env, { nowMs });
  assert.equal(result.unchanged, 1);
  assert.equal(result.outcomes[0].action, "claim_lost");
  assert.match(calls.batches[0][0].sql, /claim_token=\?5/);
});

test("reports unchanged when the task transition succeeds but workflow transition loses its fence", async () => {
  const { env, calls } = setup(expired, { updateChanges: 1, workflowChanges: 0 });
  const result = await recoverExpiredAgentTasks(env, { nowMs });
  assert.equal(result.recovered, 0);
  assert.equal(result.unchanged, 1);
  assert.equal(result.outcomes[0].action, "claim_lost");
  assert.match(calls.batches[0][1].sql, /status='running'/);
});

test("uses a bounded candidate limit and handles empty recovery queues", async () => {
  const { env, calls } = setup([]);
  const result = await recoverExpiredAgentTasks(env, { nowMs, limit: 5000 });
  assert.equal(result.examined, 0);
  assert.equal(calls.queries[0].params[1], 100);
  assert.equal(calls.batches.length, 0);
});

test("rejects invalid recovery clock and missing database", async () => {
  await assert.rejects(() => recoverExpiredAgentTasks({}, {}), /database_binding_unavailable/);
  const { env } = setup([]);
  await assert.rejects(() => recoverExpiredAgentTasks(env, { nowMs: -1 }), /invalid_recovery_clock/);
});
