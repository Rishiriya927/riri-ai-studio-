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
  assert.deepEqual(result.pending, []);
  assert.deepEqual(result.blocked, [
    { taskId: "review", reason: "agent_runtime_not_available" },
    { taskId: "publish", reason: "agent_runtime_not_available" }
  ]);
});

test("does not enqueue specification-only agents that have no trusted queue adapter", async () => {
  let calls = 0;
  const result = await enqueueReadyPlanTasks({
    plan: { summary: "Queue QA analysis", tasks: [
      { taskId: "qa", agentId: "qa", operationId: "prepare_test_plan", objective: "Prepare QA analysis." }
    ] },
    projectId: "riri-6",
    idempotencyKey: "unsupported-agent",
    enqueueTask: async () => { calls++; return { ok: true }; }
  });
  assert.equal(result.ok, true);
  assert.equal(calls, 0);
  assert.deepEqual(result.blocked, [{ taskId: "qa", reason: "agent_runtime_not_available" }]);
});

test("rejects plans without an explicit project scope", async () => {
  const result = await enqueueReadyPlanTasks({ plan, idempotencyKey: "unscoped", enqueueTask: async () => ({ ok: true }) });
  assert.equal(result.status, 400);
  assert.equal(result.error, "invalid_project_id");
});

test("rejects invalid plans and missing queue adapter", async () => {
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
      { taskId: "b", agentId: "github-ops", operationId: "read_branch", objective: "B" }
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


import { validateTaskRequest } from "../src/agents/task-contract.js";
import { trustedOperationPolicyForAgent } from "../src/agents/operation-policy.js";

test("queues the Boss Agent with a bounded nested read-only specialist plan", async () => {
  const nestedPlan = {
    summary: "Read-only specialist checks",
    tasks: [{
      taskId: "branch-check",
      agentId: "github-ops",
      operationId: "read_branch",
      objective: "Inspect the approved RiRi development branch"
    }]
  };
  const calls = [];
  const result = await enqueueReadyPlanTasks({
    projectId: "riri-6",
    idempotencyKey: "boss-plan-key",
    plan: {
      summary: "Ask Boss to coordinate read-only checks",
      tasks: [{
        taskId: "boss",
        agentId: "orchestrator",
        operationId: "plan_work",
        objective: "Coordinate approved specialist checks"
      }]
    },
    inputByTaskId: { boss: { goal: "Verify RiRi 6.0", plan: nestedPlan } },
    enqueueTask: async task => {
      calls.push(task);
      return { ok: true, taskId: "agent-task-boss", workflowId: "workflow-boss" };
    }
  });
  assert.equal(result.ok, true);
  assert.equal(result.queued.length, 1);
  assert.equal(result.queued[0].agentId, "orchestrator");
  assert.equal(calls[0].actionType, "internal");
  assert.equal(calls[0].requiresApproval, false);
  assert.deepEqual(calls[0].input.plan, nestedPlan);
  const { actionType, requiresApproval, ...clientTask } = calls[0];
  assert.equal(validateTaskRequest({ ...clientTask, idempotencyKey: "boss-contract-key" }).ok, true);
  assert.equal(trustedOperationPolicyForAgent("orchestrator", "plan_work").actionType, "internal");
});


test("retry reuses the same deterministic idempotency key after a queue failure", async () => {
  const keys = [];
  const retryPlan = {
    summary: "Retry a safe root task",
    tasks: [{ taskId: "inspect-once", agentId: "developer", operationId: "inspect_repository", objective: "Inspect safely." }]
  };
  const first = await enqueueReadyPlanTasks({
    plan: retryPlan,
    projectId: "riri-6",
    idempotencyKey: "retry-plan-7",
    enqueueTask: async task => {
      keys.push(task.idempotencyKey);
      return { ok: false, status: 503, error: "temporary_queue_failure" };
    }
  });
  assert.equal(first.ok, false);
  assert.equal(first.queued.length, 0);

  const second = await enqueueReadyPlanTasks({
    plan: retryPlan,
    projectId: "riri-6",
    idempotencyKey: "retry-plan-7",
    enqueueTask: async task => {
      keys.push(task.idempotencyKey);
      return { ok: true, taskId: "queue-task-7", workflowId: "workflow-7", deduplicated: true };
    }
  });
  assert.equal(second.ok, true);
  assert.equal(second.queued.length, 1);
  assert.equal(second.queued[0].taskIdInQueue, "queue-task-7");
  assert.deepEqual(keys, ["retry-plan-7:inspect-once", "retry-plan-7:inspect-once"]);
});

test("partial queue failure can resume without duplicating the already queued root task", async () => {
  const attempts = new Map();
  const persisted = new Map();
  const retryPlan = {
    summary: "Two independent read-only roots",
    tasks: [
      { taskId: "root-a", agentId: "developer", operationId: "inspect_repository", objective: "Inspect A." },
      { taskId: "root-b", agentId: "github-ops", operationId: "read_branch", objective: "Inspect B." }
    ]
  };
  const enqueueTask = async task => {
    attempts.set(task.idempotencyKey, (attempts.get(task.idempotencyKey) ?? 0) + 1);
    const existing = persisted.get(task.idempotencyKey);
    if (existing) return { ok: true, ...existing, deduplicated: true };
    if (task.idempotencyKey.endsWith(":root-b") && attempts.get(task.idempotencyKey) === 1) {
      return { ok: false, status: 503, error: "temporary_queue_failure" };
    }
    const record = {
      taskId: "queue-" + task.idempotencyKey,
      workflowId: "workflow-" + task.idempotencyKey
    };
    persisted.set(task.idempotencyKey, record);
    return { ok: true, ...record };
  };
  const args = {
    plan: retryPlan, projectId: "riri-6", idempotencyKey: "partial-plan-9", enqueueTask
  };
  const first = await enqueueReadyPlanTasks(args);
  assert.equal(first.ok, false);
  assert.equal(first.queued.length, 1);
  assert.equal(first.queued[0].taskId, "root-a");
  assert.equal(first.queued[0].taskIdInQueue, "queue-partial-plan-9:root-a");
  assert.equal(persisted.size, 1);

  const second = await enqueueReadyPlanTasks(args);
  assert.equal(second.ok, true);
  assert.equal(second.queued.length, 2);
  assert.equal(second.queued[0].deduplicated, true);
  assert.equal(second.queued[0].taskIdInQueue, "queue-partial-plan-9:root-a");
  assert.equal(second.queued[1].taskIdInQueue, "queue-partial-plan-9:root-b");
  assert.equal(attempts.get("partial-plan-9:root-a"), 2);
  assert.equal(attempts.get("partial-plan-9:root-b"), 2);
  assert.equal(persisted.size, 2);
});
