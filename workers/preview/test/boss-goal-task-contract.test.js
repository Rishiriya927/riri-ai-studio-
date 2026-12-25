import test from "node:test";
import assert from "node:assert/strict";
import { validateTaskRequest } from "../src/agents/task-contract.js";

const base = {
  agentId: "orchestrator",
  operationId: "plan_work",
  objective: "Plan a read-only review from this goal.",
  idempotencyKey: "boss-goal-test-1",
  projectId: "riri-6"
};

test("accepts a goal-only Boss task so the server can generate its plan", () => {
  const result = validateTaskRequest({ ...base, input: { goal: "Inspect GitHub CI and repository status." } });
  assert.equal(result.ok, true);
  assert.equal(result.value.input.goal, "Inspect GitHub CI and repository status.");
});

test("keeps optional caller-supplied plans bounded by the registered schema", () => {
  const result = validateTaskRequest({
    ...base,
    input: {
      goal: "Inspect the repository.",
      plan: {
        summary: "Read-only repository review",
        tasks: [{
          taskId: "branch",
          agentId: "github-ops",
          operationId: "read_branch",
          objective: "Inspect branch metadata."
        }]
      }
    }
  });
  assert.equal(result.ok, true);
});

test("rejects Boss input without a goal and rejects unknown input fields", () => {
  const missing = validateTaskRequest({ ...base, input: {} });
  assert.equal(missing.ok, false);
  assert.ok(missing.errors.includes("agent_input_missing_required:input.goal"));
  const extra = validateTaskRequest({
    ...base,
    input: { goal: "Inspect the repository.", executeDeploy: true }
  });
  assert.equal(extra.ok, false);
  assert.ok(extra.errors.includes("agent_input_unknown_property:input.executeDeploy"));
});
