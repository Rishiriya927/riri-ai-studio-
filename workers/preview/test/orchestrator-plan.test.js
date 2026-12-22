import test from "node:test";
import assert from "node:assert/strict";
import { validateOrchestratorPlan } from "../src/agents/orchestrator-plan.js";

const valid = {
  summary: "Review and test a scoped preview API change.",
  tasks: [
    { taskId: "inspect", agentId: "developer", objective: "Inspect the changed API files." },
    { taskId: "review", agentId: "security", objective: "Review request validation.", dependsOn: ["inspect"] },
    { taskId: "qa", agentId: "qa", objective: "Prepare QA checks.", dependsOn: ["inspect", "review"] }
  ]
};

test("accepts a bounded plan with known agents and valid dependency order", () => {
  const result = validateOrchestratorPlan(valid);
  assert.equal(result.ok, true);
  assert.deepEqual(result.value.tasks[2].dependsOn, ["inspect", "review"]);
});

test("rejects unknown agents, duplicate task IDs and unknown dependencies", () => {
  const result = validateOrchestratorPlan({
    summary: "Invalid plan",
    tasks: [
      { taskId: "same", agentId: "intruder", objective: "Do work" },
      { taskId: "same", agentId: "qa", objective: "Check work", dependsOn: ["missing"] }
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
      { taskId: "a", agentId: "developer", objective: "A", dependsOn: ["b"] },
      { taskId: "b", agentId: "qa", objective: "B", dependsOn: ["a"] }
    ]
  });
  assert.equal(cycle.ok, false);
  assert.ok(cycle.errors.includes("dependency_cycle"));
  const self = validateOrchestratorPlan({
    summary: "Self",
    tasks: [{ taskId: "a", agentId: "qa", objective: "A", dependsOn: ["a"] }]
  });
  assert.ok(self.errors.includes("self_dependency:a"));
});

test("requires approval flags for high-impact task action types", () => {
  const result = validateOrchestratorPlan({
    summary: "Publish after review",
    tasks: [{ taskId: "publish", agentId: "backend", objective: "Publish release", actionType: "external_publish" }]
  });
  assert.equal(result.ok, false);
  assert.ok(result.errors.includes("approval_flag_required:tasks[0]"));
  const approved = validateOrchestratorPlan({
    summary: "Publish after review",
    tasks: [{ taskId: "publish", agentId: "backend", objective: "Publish release", actionType: "external_publish", requiresApproval: true }]
  });
  assert.equal(approved.ok, true);
  assert.equal(approved.value.tasks[0].requiresApproval, true);
});

test("rejects extra fields and oversized plans", () => {
  const extra = validateOrchestratorPlan({ ...valid, unexpected: true });
  assert.ok(extra.errors.includes("unknown_plan_field:unexpected"));
  const tooMany = validateOrchestratorPlan({
    summary: "Too many",
    tasks: Array.from({ length: 13 }, (_, i) => ({ taskId: "t" + i, agentId: "qa", objective: "Check" }))
  });
  assert.ok(tooMany.errors.includes("invalid_task_count"));
});
