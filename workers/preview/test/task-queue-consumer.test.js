import test from "node:test";
import assert from "node:assert/strict";
import { consumeClaimedTaskBatch } from "../src/agents/task-queue-consumer.js";

const task = id => ({
  taskId: "task-" + id,
  workflowId: "workflow-" + id,
  projectId: "project-a",
  agentId: "developer",
  operationId: "inspect_repository",
  actionType: "read_repository",
  requiresApproval: false,
  objective: "Inspect change " + id,
  status: "running",
  claimToken: "claim-token-" + id,
  leaseExpiresAt: "2027-01-01T00:02:00.000Z",
  input: {}
});

function envWithStore() {
  return { RIRI6_DB: {
    prepare(sql) {
      return { bind(...args) {
        return {
          sql,
          args,
          async first() { return null; },
          async run() { return { success: true, meta: { changes: 1 } }; }
        };
      } };
    },
    async batch(statements) { return statements.map(() => ({ success: true, meta: { changes: 1 } })); }
  } };
}

test("consumes a bounded batch of atomically claimed tasks and persists each result", async () => {
  const claims = [task("1"), task("2"), null];
  let calls = 0;
  const receivedProjects = [];
  const result = await consumeClaimedTaskBatch({
    env: envWithStore(), actorId: "owner-1", projectId: "project-a", batchSize: 5,
    claimNextTask: async () => {
      calls++;
      const next = claims.shift();
      return next ? { ok: true, task: next } : null;
    },
    executeAgent: async taskInfo => {
      receivedProjects.push(taskInfo.projectId);
      return {
      status: "completed",
      summary: "Completed " + taskInfo.taskId,
      evidence: [{ kind: "test", reference: "test-" + taskInfo.taskId }]
    };
    },
    now: () => new Date("2026-12-23T00:00:00.000Z")
  });
  assert.equal(result.ok, true);
  assert.equal(result.processedCount, 2);
  assert.equal(calls, 3);
  assert.deepEqual(receivedProjects, ["project-a", "project-a"]);
});

test("stops claiming on a claim adapter failure before starting any execution", async () => {
  let calls = 0;
  let executions = 0;
  const result = await consumeClaimedTaskBatch({
    env: envWithStore(), actorId: "owner-1", projectId: "project-a",
    claimNextTask: async () => {
      calls++;
      if (calls === 1) return { ok: true, task: task("1") };
      throw new Error("database details");
    },
    executeAgent: async taskInfo => {
      executions++;
      return {
        status: "completed", summary: "Done.",
        evidence: [{ kind: "test", reference: "test-1" }]
      };
    }
  });
  assert.equal(result.error, "task_claim_failed");
  assert.equal(result.processed.length, 0);
  assert.equal(executions, 0);
  assert.equal(JSON.stringify(result).includes("database details"), false);
});

test("rejects unbounded batches and missing claim adapters", async () => {
  const invalid = await consumeClaimedTaskBatch({
    env: envWithStore(), actorId: "owner-1", projectId: "project-a", batchSize: 100,
    claimNextTask: async () => null, executeAgent: async () => ({})
  });
  assert.equal(invalid.error, "invalid_batch_size");
  const missing = await consumeClaimedTaskBatch({
    env: envWithStore(), actorId: "owner-1", projectId: "project-a"
  });
  assert.equal(missing.ok, true);
  assert.equal(missing.processedCount, 0);
});

test("reports result persistence failure after a single bounded claim", async () => {
  let claims = 0;
  const env = { RIRI6_DB: {
    prepare(sql) { return { bind(...args) { return { sql, args }; } }; },
    async batch() { return []; }
  } };
  const result = await consumeClaimedTaskBatch({
    env, actorId: "owner-1", projectId: "project-a",
    claimNextTask: async () => {
      claims++;
      return claims === 1 ? { ok: true, task: task("1") } : null;
    },
    executeAgent: async () => ({
      status: "completed", summary: "Done.",
      evidence: [{ kind: "test", reference: "test-1" }]
    }),
    now: () => new Date("2026-12-23T00:00:00.000Z")
  });
  assert.equal(result.ok, false);
  assert.equal(claims, 2);
  assert.equal(result.error, "result_store_write_failed");
});

test("requires project scope and rejects claims belonging to another project", async () => {
  const missing = await consumeClaimedTaskBatch({ env: envWithStore(), actorId: "owner-1", claimNextTask: async () => null });
  assert.equal(missing.error, "invalid_task_project");
  const cross = await consumeClaimedTaskBatch({
    env: envWithStore(), actorId: "owner-1", projectId: "project-a",
    claimNextTask: async () => ({ ok: true, task: { ...task("x"), projectId: "banking-app" } }),
    executeAgent: async () => { throw new Error("must_not_execute"); }
  });
  assert.equal(cross.error, "invalid_task_claim");
});

test("executes a bounded set of atomically claimed tasks concurrently", async () => {
  const claims = [task("parallel-1"), task("parallel-2"), task("parallel-3"), null];
  let active = 0;
  let maxActive = 0;
  const result = await consumeClaimedTaskBatch({
    env: envWithStore(), actorId: "owner-1", projectId: "project-a", batchSize: 3,
    claimNextTask: async () => {
      const next = claims.shift();
      return next ? { ok: true, task: next } : null;
    },
    executeAgent: async taskInfo => {
      active++;
      maxActive = Math.max(maxActive, active);
      await new Promise(resolve => setTimeout(resolve, 10));
      active--;
      return {
        status: "completed", summary: "Done " + taskInfo.taskId,
        evidence: [{ kind: "test", reference: "test-" + taskInfo.taskId }]
      };
    },
    now: () => new Date("2026-12-23T00:00:00.000Z")
  });
  assert.equal(result.ok, true);
  assert.equal(result.processedCount, 3);
  assert.equal(maxActive, 3);
});
