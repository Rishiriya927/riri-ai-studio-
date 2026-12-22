import test from "node:test";
import assert from "node:assert/strict";
import { validateTaskAuditRecord } from "../src/agents/task-audit-read.js";

const row = {
  id: "audit-1",
  actor_id: "owner-1",
  action: "agent_task_result_persisted",
  target_type: "agent_task",
  target_id: "task-1",
  detail_json: JSON.stringify({ workflowId: "workflow-1", agentId: "developer", resultStatus: "completed" }),
  created_at: "2026-12-22T12:00:00.000Z"
};

test("returns only a scoped, validated audit summary", () => {
  const result = validateTaskAuditRecord(row, "owner-1", "task-1");
  assert.equal(result.ok, true);
  assert.equal(result.value.agentId, "developer");
  assert.equal(result.value.resultStatus, "completed");
  assert.equal(Object.hasOwn(result.value, "detail_json"), false);
});

test("denies another owner or another task", () => {
  assert.equal(validateTaskAuditRecord(row, "owner-2", "task-1").ok, false);
  assert.equal(validateTaskAuditRecord(row, "owner-1", "task-2").ok, false);
});

test("rejects malformed or unexpected audit detail", () => {
  assert.equal(validateTaskAuditRecord({ ...row, detail_json: "{" }, "owner-1", "task-1").ok, false);
  assert.equal(validateTaskAuditRecord({ ...row, action: "other_action" }, "owner-1", "task-1").ok, false);
});
