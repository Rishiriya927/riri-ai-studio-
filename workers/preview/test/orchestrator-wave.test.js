import test from "node:test";
import assert from "node:assert/strict";
import { resolveNextOrchestratorWave } from "../src/agents/orchestrator-wave.js";

const plan = {
  tasks: [
    { taskId: "dev", agentId: "developer", dependsOn: [] },
    { taskId: "github", agentId: "github-ops", dependsOn: ["dev"] },
    { taskId: "cloudflare", agentId: "cloudflare-ops", dependsOn: ["github"] },
    { taskId: "security", agentId: "security", dependsOn: ["dev"] }
  ]
};

test("queues only the first wave before prerequisites complete", () => {
  const result = resolveNextOrchestratorWave({ plan });
  assert.equal(result.ok, true);
  assert.deepEqual(result.ready.map(task => task.taskId), ["dev"]);
  assert.deepEqual(result.pending.map(task => task.taskId), ["github", "cloudflare"]);
  assert.deepEqual(result.blocked, [{ taskId: "security", reason: "agent_runtime_not_available" }]);
});

test("releases the next dependency only after a completed verified result", () => {
  const result = resolveNextOrchestratorWave({
    plan,
    results: [{ taskId: "dev", status: "completed" }]
  });
  assert.deepEqual(result.ready.map(task => task.taskId), ["github"]);
  assert.deepEqual(result.pending.map(task => task.taskId), ["cloudflare"]);
});

test("blocks descendants when a prerequisite fails or is partial", () => {
  const failed = resolveNextOrchestratorWave({
    plan,
    results: [{ taskId: "dev", status: "failed" }]
  });
  assert.deepEqual(failed.blocked, [
    { taskId: "github", reason: "dependency_not_completed", dependencyTaskId: "dev" },
    { taskId: "security", reason: "agent_runtime_not_available" }
  ]);
  assert.deepEqual(failed.pending.map(task => task.taskId), ["cloudflare"]);

  const partial = resolveNextOrchestratorWave({
    plan,
    results: [{ taskId: "dev", status: "partial" }]
  });
  assert.equal(partial.ready.length, 0);
  assert.equal(partial.blocked[0].reason, "dependency_not_completed");
});

test("does not release tasks requiring owner approval", () => {
  const approvalPlan = {
    tasks: [{ taskId: "write", agentId: "github-ops", requiresApproval: true, dependsOn: [] }]
  };
  const result = resolveNextOrchestratorWave({ plan: approvalPlan });
  assert.deepEqual(result.ready, []);
  assert.deepEqual(result.blocked, [{ taskId: "write", reason: "owner_approval_required" }]);
});

test("rejects duplicate or malformed task results", () => {
  const result = resolveNextOrchestratorWave({
    plan,
    results: [
      { taskId: "dev", status: "completed" },
      { taskId: "dev", status: "completed" }
    ]
  });
  assert.deepEqual(result, { ok: false, error: "invalid_orchestrator_task_result" });
});

test("rejects result identities and dependencies outside the plan", () => {
  const unknownResult = resolveNextOrchestratorWave({
    plan,
    results: [{ taskId: "not-in-plan", status: "completed" }]
  });
  assert.deepEqual(unknownResult, { ok: false, error: "invalid_orchestrator_task_result" });

  const missingDependency = resolveNextOrchestratorWave({
    plan: { tasks: [{ taskId: "task-a", agentId: "developer", dependsOn: ["missing"] }] }
  });
  assert.deepEqual(missingDependency, { ok: false, error: "invalid_orchestrator_dependency" });
});


test("releases dependencies from persisted succeeded results only with evidence", () => {
  const persisted = resolveNextOrchestratorWave({
    plan,
    results: [{
      taskId: "dev",
      status: "succeeded",
      result: { status: "completed", evidence: [{ kind: "test", reference: "ci-run-1" }] }
    }]
  });
  assert.deepEqual(persisted.ready.map(task => task.taskId), ["github"]);

  const unverified = resolveNextOrchestratorWave({
    plan,
    results: [{ taskId: "dev", status: "succeeded" }]
  });
  assert.deepEqual(unverified, { ok: false, error: "invalid_orchestrator_task_result" });
});
