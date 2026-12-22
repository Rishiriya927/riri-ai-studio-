import test from "node:test";
import assert from "node:assert/strict";
import { createTaskResultEnvelope, parseTaskResultEnvelope } from "../src/agents/task-result-envelope.js";

const base = {
  taskId: "task-1",
  workflowId: "workflow-1",
  agentId: "developer",
  recordedAt: "2026-12-22T12:00:00.000Z",
  result: {
    status: "completed",
    summary: "Reviewed the change and tests passed.",
    evidence: [{ kind: "test", reference: "ci-run-123" }],
    testRunIds: ["ci-run-123"]
  }
};

test("creates bounded evidence-backed persistence envelope", () => {
  const created = createTaskResultEnvelope(base);
  assert.equal(created.ok, true);
  assert.equal(created.value.taskStatus, "succeeded");
  assert.equal(JSON.parse(created.serialized).result.evidence[0].reference, "ci-run-123");
});

test("rejects invalid identifiers, dates, and unsupported result payloads", () => {
  assert.equal(createTaskResultEnvelope({ ...base, taskId: "../bad" }).ok, false);
  assert.equal(createTaskResultEnvelope({ ...base, recordedAt: "not-a-date" }).ok, false);
  assert.equal(createTaskResultEnvelope({ ...base, result: { status: "completed", summary: "No evidence", evidence: [] } }).ok, false);
});

test("round-trips valid envelopes and rejects malformed or oversized data", () => {
  const created = createTaskResultEnvelope(base);
  assert.equal(parseTaskResultEnvelope(created.serialized).ok, true);
  assert.equal(parseTaskResultEnvelope("{bad").ok, false);
  assert.equal(parseTaskResultEnvelope("x".repeat(25 * 1024)).ok, false);
});
