import test from "node:test";
import assert from "node:assert/strict";
import { validateOrchestratorPlan } from "../src/agents/orchestrator-plan.js";

const valid = {
  summary: "Review and test a scoped preview API change.",
  tasks: [
    { taskId: "inspect", agentId: "developer", operationId: "inspect_repository", objective: "Inspect the changed API files." },
    { taskId: "review", agentId: "security", operationId: "inspect_security", objective: "Review request validation.", dependsOn: ["inspect"] },
    { taskId: "qa", agentId: "qa", operationId: "prepare_test_plan", objective: "Prepare QA checks.", dependsOn: ["inspect", "review"] }
  ]
};

test("accepts a bounded plan and derives action policy from agent IDs", () => {
  const result = validateOrchestratorPlan(valid);
  assert.equal(result.ok, true);
  assert.deepEqual(result.value.tasks[2].dependsOn, ["inspect", "review"]);
  assert.equal(result.value.tasks[0].actionType, "read_repository");
  assert.equal(result.value.tasks[0].requiresApproval, false);
});

test("rejects unknown agents, duplicate task IDs and unknown dependencies", () => {
  const result = validateOrchestratorPlan({
    summary: "Invalid plan",
    tasks: [
      { taskId: "same", agentId: "intruder", operationId: "x", objective: "Do work" },
      { taskId: "same", agentId: "qa", operationId: "prepare_test_plan", objective: "Check work", dependsOn: ["missing"] }
    ]
  });
  assert.equal(result.ok, false);
  assert.ok(result.errors.includes("unknown_agent:tasks[0]"));
  assert.ok(result.errors.includes("duplicate_task_id:same"));
  assert.ok(result.errors.includes("unknown_dependency:same:missing"));
});

test("rejects dependency cycles and self dependencies", () => {
  const cycle = validateOrchestratorPlan({
    summary: "Cycle",
    tasks: [
      { taskId: "a", agentId: "developer", operationId: "inspect_repository", objective: "A", dependsOn: ["b"] },
      { taskId: "b", agentId: "qa", operationId: "prepare_test_plan", objective: "B", dependsOn: ["a"] }
    ]
  });
  assert.equal(cycle.ok, false);
  assert.ok(cycle.errors.includes("dependency_cycle"));
  const self = validateOrchestratorPlan({
    summary: "Self",
    tasks: [{ taskId: "a", agentId: "qa", operationId: "prepare_test_plan", objective: "A", dependsOn: ["a"] }]
  });
  assert.ok(self.errors.includes("self_dependency:a"));
});

test("rejects client-supplied action classifications and approval flags", () => {
  const result = validateOrchestratorPlan({
    summary: "Try to escalate",
    tasks: [{ taskId: "publish", agentId: "qa", objective: "Publish", actionType: "internal", requiresApproval: false }]
  });
  assert.equal(result.ok, false);
  assert.ok(result.errors.includes("unknown_task_field:tasks[0].actionType"));
  assert.ok(result.errors.includes("unknown_task_field:tasks[0].requiresApproval"));
});

test("derives approval requirement for agents with high-impact execution scope", () => {
  const result = validateOrchestratorPlan({
    summary: "Database work",
    tasks: [{ taskId: "db", agentId: "database", operationId: "draft_migration", objective: "Apply migration" }]
  });
  assert.equal(result.ok, true);
  assert.equal(result.value.tasks[0].actionType, "migration_draft");
  assert.equal(result.value.tasks[0].requiresApproval, true);
});

test("rejects extra fields and oversized plans", () => {
  const extra = validateOrchestratorPlan({ ...valid, unexpected: true });
  assert.ok(extra.errors.includes("unknown_plan_field:unexpected"));
  const tooMany = validateOrchestratorPlan({
    summary: "Too many",
    tasks: Array.from({ length: 13 }, (_, i) => ({ taskId: "t" + i, agentId: "qa", operationId: "prepare_test_plan", objective: "Check" }))
  });
  assert.ok(tooMany.errors.includes("invalid_task_count"));
});
