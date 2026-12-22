import test from "node:test";
import assert from "node:assert/strict";
import { validateTaskRequest, canTransitionTask, taskRequiresApproval } from "../src/agents/task-contract.js";

test("accepts a bounded known-agent task with schema-valid QA input", () => {
  const result = validateTaskRequest({
    agentId: "qa",
    objective: "Review the preview API contract",
    input: { changedFiles: ["workers/preview/src/index.js"], acceptanceCriteria: ["Check origin validation"] },
    idempotencyKey: "qa-contract-check-001"
  });
  assert.equal(result.ok, true);
  assert.equal(result.value.agentId, "qa");
});

test("rejects unknown agents and oversized objectives", () => {
  const result = validateTaskRequest({ agentId: "unknown", objective: "x".repeat(4001), idempotencyKey: "test-002" });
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

test("rejects missing required agent-specific input fields", () => {
  const result = validateTaskRequest({ agentId: "orchestrator", objective: "Plan work", input: {}, idempotencyKey: "orch-1" });
  assert.equal(result.ok, false);
  assert.ok(result.errors.includes("agent_input_missing_required:input.goal"));
});

test("rejects unknown input fields when an agent schema is closed", () => {
  const result = validateTaskRequest({ agentId: "security", objective: "Review auth", input: { objective: "Review auth", unexpected: true }, idempotencyKey: "sec-1" });
  assert.equal(result.ok, false);
  assert.ok(result.errors.includes("agent_input_unknown_property:input.unexpected"));
});

test("enforces nested array item types and bounds", () => {
  const result = validateTaskRequest({ agentId: "developer", objective: "Implement tests", input: { objective: "Implement tests", files: [42], acceptanceCriteria: ["a".repeat(501)] }, idempotencyKey: "dev-1" });
  assert.equal(result.ok, false);
  assert.ok(result.errors.includes("agent_input_invalid_type:input.files[0]"));
  assert.ok(result.errors.includes("agent_input_too_long:input.acceptanceCriteria[0]"));
});

test("enforces typed booleans and non-negative integer values", () => {
  const db = validateTaskRequest({ agentId: "database", objective: "Inspect schema", input: { objective: "Inspect schema", readOnly: "yes" }, idempotencyKey: "db-1" });
  assert.equal(db.ok, false);
  assert.ok(db.errors.includes("agent_input_invalid_type:input.readOnly"));
  const research = validateTaskRequest({ agentId: "research", objective: "Compare providers", input: { question: "Compare", budgetLimitMinor: -1 }, idempotencyKey: "research-1" });
  assert.equal(research.ok, false);
  assert.ok(research.errors.includes("agent_input_below_minimum:input.budgetLimitMinor"));
});
