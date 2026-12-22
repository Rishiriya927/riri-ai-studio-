import test from "node:test";
import assert from "node:assert/strict";
import { validateTaskRequest, canTransitionTask, taskRequiresApproval } from "../src/agents/task-contract.js";

test("accepts a bounded known-agent task", () => {
  const result = validateTaskRequest({
    agentId: "qa",
    objective: "Review the preview API contract",
    input: { branch: "riri-6.0-development" },
    idempotencyKey: "qa-contract-check-001"
  });
  assert.equal(result.ok, true);
  assert.equal(result.value.agentId, "qa");
});

test("rejects unknown agents and oversized objectives", () => {
  const result = validateTaskRequest({
    agentId: "unknown",
    objective: "x".repeat(4001),
    idempotencyKey: "test-002"
  });
  assert.equal(result.ok, false);
  assert.ok(result.errors.includes("unknown_agent"));
  assert.ok(result.errors.includes("invalid_objective"));
});

test("enforces task lifecycle transitions", () => {
  assert.equal(canTransitionTask("queued", "running"), true);
  assert.equal(canTransitionTask("running", "succeeded"), true);
  assert.equal(canTransitionTask("succeeded", "running"), false);
  assert.equal(canTransitionTask("failed", "queued"), true);
});

test("marks high-impact actions for owner approval", () => {
  assert.equal(taskRequiresApproval("migration_apply"), true);
  assert.equal(taskRequiresApproval("external_publish"), true);
  assert.equal(taskRequiresApproval("read_repository"), false);
});
