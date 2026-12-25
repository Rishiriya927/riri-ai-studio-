import test from "node:test";
import assert from "node:assert/strict";
import { enqueueReadyPlanTasks } from "../src/agents/orchestrator-queue.js";

const plan = {
  summary: "Inspect and test preview change.",
  tasks: [
    { taskId: "inspect", agentId: "developer", operationId: "inspect_repository", objective: "Inspect files." },
    { taskId: "review", agentId: "security", operationId: "inspect_security", objective: "Review risks.", dependsOn: ["inspect"] },
    { taskId: "publish", agentId: "backend", operationId: "draft_api_change", objective: "Publish release." }
  ]
};

test("queues only root tasks and defers dependent and high-impact tasks", async () => {
  const calls = [];
  const result = await enqueueReadyPlanTasks({
    plan,
    projectId: "project-1",
    idempotencyKey: "plan-1",
    enqueueTask: async task => {
      calls.push(task);
      return { ok: true, taskId: "db-" + task.agentId, workflowId: "wf-" + task.agentId };
    }
  });
  assert.equal(result.ok, true);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].agentId, "developer");
  assert.equal(calls[0].idempotencyKey, "plan-1:inspect");
  assert.deepEqual(result.pending, [{ taskId: "review", dependsOn: ["inspect"] }]);
  assert.equal(result.blocked[0].taskId, "publish");
  assert.equal(result.blocked[0].reason, "owner_approval_required");
});

test("rejects plans without an explicit project scope", async () => {\n  const result = await enqueueReadyPlanTasks({ plan, idempotencyKey: "unscoped", enqueueTask: async () => ({ ok: true }) });\n  assert.equal(result.status, 400);\n  assert.equal(result.error, "invalid_project_id");\n});\n\ntest("rejects invalid plans and missing queue adapter", async () => {
  const invalid = await enqueueReadyPlanTasks({ plan: { summary: "", tasks: [] }, idempotencyKey: "x", enqueueTask: async () => ({ ok: true }) });
  assert.equal(invalid.error, "invalid_orchestrator_plan");
  const missing = await enqueueReadyPlanTasks({ plan, idempotencyKey: "x" });
  assert.equal(missing.error, "queue_adapter_not_configured");
});

test("stops safely on queue failure and reports already queued tasks", async () => {
  let calls = 0;
  const result = await enqueueReadyPlanTasks({
    plan: { summary: "Two roots", tasks: [
      { taskId: "a", agentId: "developer", operationId: "inspect_repository", objective: "A" },
      { taskId: "b", agentId: "qa", operationId: "prepare_test_plan", objective: "B" }
    ] },
    projectId: "project-1",
    idempotencyKey: "plan-2",
    enqueueTask: async () => {
      calls++;
      return calls === 1 ? { ok: true, taskId: "db-a", workflowId: "wf-a" } : { ok: false, status: 409, error: "agent_not_enabled" };
    }
  });
  assert.equal(result.ok, false);
  assert.equal(result.queued.length, 1);
  assert.equal(result.error, "agent_not_enabled");
});
