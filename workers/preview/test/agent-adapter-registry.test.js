import test from "node:test";
import assert from "node:assert/strict";
import { executeAgentAdapter, resolveAgentAdapter } from "../src/agents/agent-adapter-registry.js";

const task = {
  projectId: "project-a",
  agentId: "qa",
  operationId: "prepare_test_plan",
  objective: "Review the supplied test output.",
  input: { changedFiles: ["src/example.js"], testOutput: "All tests passed." },
  idempotencyKey: "qa-check-1"
};
const evidenceResult = {
  status: "completed",
  summary: "Reviewed the supplied test output.",
  evidence: [{ kind: "source", reference: "src:example.js" }]
};

test("resolves only known, explicitly injected adapters", () => {
  assert.equal(resolveAgentAdapter({}, "qa").error, "adapter_not_configured");
  assert.equal(resolveAgentAdapter({ qa: async () => evidenceResult }, "unknown").error, "unknown_agent");
  assert.equal(resolveAgentAdapter({ qa: async () => evidenceResult }, "qa").ok, true);
});

test("executes an injected adapter with validated, bounded task input", async () => {
  let received;
  const result = await executeAgentAdapter({
    adapters: { qa: async input => { received = input; return evidenceResult; } },
    task
  });
  assert.equal(result.ok, true);
  assert.equal(received.agentId, "qa");
  assert.equal(received.objective, task.objective);
  assert.equal(result.result.status, "completed");
});

test("does not invoke adapters for invalid tasks or missing adapters", async () => {
  let called = false;
  const adapters = { qa: async () => { called = true; return evidenceResult; } };
  const invalid = await executeAgentAdapter({ adapters, task: { ...task, input: { unknown: true } } });
  assert.equal(invalid.error, "invalid_task");
  assert.equal(called, false);
  const missing = await executeAgentAdapter({ adapters: {}, task });
  assert.equal(missing.error, "adapter_not_configured");
});

test("rejects adapter output without evidence and normalizes adapter failures", async () => {
  const invalid = await executeAgentAdapter({
    adapters: { qa: async () => ({ status: "completed", summary: "Done", evidence: [] }) },
    task
  });
  assert.equal(invalid.error, "invalid_agent_result");
  const failed = await executeAgentAdapter({ adapters: { qa: async () => { throw new Error("secret detail"); } }, task });
  assert.equal(failed.error, "adapter_failed");
  assert.equal(JSON.stringify(failed).includes("secret detail"), false);
});

test("bounds adapter timeout configuration", async () => {
  const result = await executeAgentAdapter({ adapters: { qa: async () => evidenceResult }, task, timeoutMs: 31_000 });
  assert.equal(result.error, "invalid_timeout");
});
