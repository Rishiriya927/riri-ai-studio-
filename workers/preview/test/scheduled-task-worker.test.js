import test from "node:test";
import assert from "node:assert/strict";
import { runScheduledAgentTaskBatch } from "../src/agents/scheduled-task-worker.js";

function envFor({ scheduled = true, readonly = true, ownerAllowed = true, dbFails = false } = {}) {
  const calls = [];
  return {
    OWNER_ID: "owner-1",
    AGENT_SCHEDULED_EXECUTION_ENABLED: scheduled ? "true" : "false",
    AGENT_READONLY_EXECUTION_ENABLED: readonly ? "true" : "false",
    RIRI6_DB: {
      calls,
      prepare(sql) {
        return {
          bind(...args) {
            return {
              async first() {
                calls.push({ sql, args });
                if (dbFails) throw new Error("database details");
                return sql.includes("project_owners") && ownerAllowed ? { allowed: 1 } : null;
              }
            };
          }
        };
      }
    }
  };
}

test("scheduled task execution is disabled unless separately opted in", async () => {
  let consumed = false;
  const env = envFor({ scheduled: false });
  const result = await runScheduledAgentTaskBatch(env, {
    consumeBatch: async () => { consumed = true; }
  });
  assert.equal(result.state, "disabled");
  assert.equal(result.reason, "scheduled_execution_not_enabled");
  assert.equal(consumed, false);
  assert.equal(env.RIRI6_DB.calls.length, 0);
});

test("scheduled task execution also requires the existing read-only execution gate", async () => {
  const result = await runScheduledAgentTaskBatch(envFor({ readonly: false }), {
    consumeBatch: async () => { throw new Error("must_not_execute"); }
  });
  assert.equal(result.state, "disabled");
  assert.equal(result.reason, "readonly_execution_not_enabled");
});

test("scheduled execution requires an explicit owner mapping for RiRi 6.0", async () => {
  const env = envFor({ ownerAllowed: false });
  const result = await runScheduledAgentTaskBatch(env, {
    consumeBatch: async () => { throw new Error("must_not_execute"); }
  });
  assert.equal(result.state, "blocked");
  assert.equal(result.error, "scheduled_project_owner_required");
  assert.deepEqual(env.RIRI6_DB.calls[0].args, ["riri-6", "owner-1"]);
});

test("scheduled execution delegates only a tiny batch for the owner-mapped RiRi project", async () => {
  const env = envFor();
  let received;
  const result = await runScheduledAgentTaskBatch(env, {
    consumeBatch: async args => {
      received = args;
      return { ok: true, status: 200, processed: [], processedCount: 0 };
    }
  });
  assert.equal(result.state, "completed");
  assert.equal(result.executionMode, "scheduled_readonly");
  assert.equal(received.actorId, "owner-1");
  assert.equal(received.projectId, "riri-6");
  assert.equal(received.batchSize, 2);
});

test("scheduled execution fails closed on database faults and invalid batch limits", async () => {
  const dbFailure = await runScheduledAgentTaskBatch(envFor({ dbFails: true }), {
    consumeBatch: async () => { throw new Error("must_not_execute"); }
  });
  assert.equal(dbFailure.error, "scheduled_project_access_unavailable");
  const invalid = await runScheduledAgentTaskBatch(envFor(), {
    batchSize: 3,
    consumeBatch: async () => { throw new Error("must_not_execute"); }
  });
  assert.equal(invalid.error, "invalid_scheduled_batch_size");
});

test("provider or queue failures are returned without leaking exception details", async () => {
  const result = await runScheduledAgentTaskBatch(envFor(), {
    consumeBatch: async () => { throw new Error("private provider response"); }
  });
  assert.equal(result.state, "failed");
  assert.equal(result.error, "scheduled_task_batch_failed");
  assert.equal(JSON.stringify(result).includes("private provider response"), false);
});
