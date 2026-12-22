import test from "node:test";
import assert from "node:assert/strict";
import { executeClaimedAgentTask } from "../src/agents/task-execution-service.js";

const task = {
  taskId: "task-123",
  workflowId: "workflow-123",
  agentId: "developer",
  objective: "Inspect a change.",
  status: "running",
  actionType: "internal",
  input: {}
};

function envWithResultStore() {
  const calls = [];
  return {
    calls,
    RIRI6_DB: {
      prepare(sql) {
        return { bind(...args) { return { sql, args }; } };
      },
      async batch(statements) {
        calls.push(statements);
        return statements.map(() => ({ success: true, meta: { changes: 1 } }));
      }
    }
  };
}

test("runs a trusted executor and persists its validated result", async () => {
  const env = envWithResultStore();
  let received;
  const result = await executeClaimedAgentTask({
    env, task, actorId: "owner-1",
    executeAgent: async value => {
      received = value;
      return { status: "completed", summary: "Review complete.", evidence: [{ kind: "test", reference: "test-123" }] };
    },
    now: () => new Date("2026-12-23T00:00:00.000Z")
  });
  assert.equal(received.agentId, "developer");
  assert.equal(result.ok, true);
  assert.equal(env.calls.length, 1);
  assert.equal(env.calls[0].length, 3);
});

test("never invokes an executor for an approval-gated action", async () => {
  let invoked = false;
  const result = await executeClaimedAgentTask({
    env: envWithResultStore(), task: { ...task, actionType: "deploy" },
    actorId: "owner-1", executeAgent: async () => { invoked = true; }
  });
  assert.equal(result.error, "owner_approval_required");
  assert.equal(invoked, false);
});

test("rejects tasks that are not already running", async () => {
  const result = await executeClaimedAgentTask({
    env: envWithResultStore(), task: { ...task, status: "queued" },
    actorId: "owner-1", executeAgent: async () => ({})
  });
  assert.equal(result.error, "invalid_claimed_task");
});

test("records executor exceptions as a failed result", async () => {
  const env = envWithResultStore();
  const result = await executeClaimedAgentTask({
    env, task, actorId: "owner-1",
    executeAgent: async () => { throw new Error("sensitive provider detail"); },
    now: () => new Date("2026-12-23T00:00:00.000Z")
  });
  assert.equal(result.ok, true);
  const serialized = env.calls[0][0].args[1];
  assert.equal(serialized.includes("sensitive provider detail"), false);
  assert.equal(JSON.parse(serialized).result.blockedReason, "agent_executor_failed");
});
