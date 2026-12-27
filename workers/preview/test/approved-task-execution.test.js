import test from "node:test";
import assert from "node:assert/strict";
import { executeApprovedTask } from "../src/agents/approved-task-execution.js";
import { fingerprintApprovalAction } from "../src/agents/approval-execution-gate.js";

const now = "2026-12-27T10:00:00.000Z";
const action = {
  operationId: "draft_patch",
  objective: "Prepare a small patch",
  input: { objective: "Prepare a small patch", files: ["src/index.js"] }
};

async function fixture(overrides = {}) {
  const fingerprint = await fingerprintApprovalAction({
    actionType: "draft_patch", targetId: "riri-6", action
  });
  const row = {
    approval_id: "approval-123",
    approval_status: "approved",
    action_type: "draft_patch",
    details: JSON.stringify(action),
    target_id: "riri-6",
    request_fingerprint: fingerprint,
    expires_at: "2026-12-27T11:00:00.000Z",
    budget_limit_minor: null,
    budget_currency: null,
    consumed_at: null,
    task_id: "task-123",
    project_id: "riri-6",
    agent_id: "developer",
    objective: "Prepare a small patch",
    task_status: "queued",
    workflow_id: "workflow-123",
    workflow_status: "queued",
    input_json: JSON.stringify({
      __ririTaskPolicy: {
        operationId: "draft_patch",
        actionType: "draft_patch",
        requiresApproval: true
      },
      input: action.input
    }),
    ...overrides
  };
  const calls = [];
  const db = {
    prepare(sql) {
      const statement = { sql, values: [], bind(...values) { this.values = values; return this; } };
      statement.first = async () => {
        calls.push({ kind: "first", sql, values: statement.values });
        return row.project_id === statement.values[1] ? row : null;
      };
      statement.run = async () => {
        calls.push({ kind: "run", sql, values: statement.values });
        return { meta: { changes: 1 } };
      };
      return statement;
    },
    async batch(statements) {
      calls.push({ kind: "batch", sql: statements.map(item => item.sql) });
      return statements.map(() => ({ success: true, meta: { changes: 1 } }));
    }
  };
  return { env: { RIRI6_DB: db }, row, calls };
}

test("dispatches only the exact approved task payload and persists its terminal state", async () => {
  const { env, calls } = await fixture();
  let dispatched;
  const result = await executeApprovedTask(env, {
    approvalId: "approval-123", actorId: "owner-1", projectId: "riri-6",
    now,
    execute: async value => {
      dispatched = value;
      return { ok: true, summary: "Draft patch prepared.", evidence: [{ kind: "artifact", reference: "draft:123" }] };
    }
  });
  assert.equal(result.ok, true);
  assert.equal(result.state, "succeeded");
  assert.equal(dispatched.action.operationId, "draft_patch");
  assert.equal(dispatched.targetId, "riri-6");
  assert.equal(calls.filter(call => call.kind === "batch").length, 2);
  assert.ok(calls.some(call => call.kind === "run" && call.sql.includes("approval_execution_succeeded")));
});

test("rejects an approval whose stored action fingerprint does not match before dispatch", async () => {
  const { env, calls } = await fixture({ request_fingerprint: "0".repeat(64) });
  let invoked = false;
  const result = await executeApprovedTask(env, {
    approvalId: "approval-123", actorId: "owner-1", projectId: "riri-6",
    now, execute: async () => { invoked = true; return { ok: true }; }
  });
  assert.equal(result.error, "approved_task_fingerprint_mismatch");
  assert.equal(invoked, false);
  assert.equal(calls.filter(call => call.kind === "batch").length, 0);
});

test("rejects cross-project execution before approval consumption", async () => {
  const { env, calls } = await fixture({ project_id: "banking-app", target_id: "banking-app" });
  let invoked = false;
  const result = await executeApprovedTask(env, {
    approvalId: "approval-123", actorId: "owner-1", projectId: "riri-6",
    now, execute: async () => { invoked = true; return { ok: true }; }
  });
  assert.equal(result.error, "approved_task_not_found");
  assert.equal(invoked, false);
  assert.equal(calls.filter(call => call.kind === "batch").length, 0);
});

test("rejects missing executor without consuming the approval", async () => {
  const { env, calls } = await fixture();
  const result = await executeApprovedTask(env, {
    approvalId: "approval-123", actorId: "owner-1", projectId: "riri-6", now
  });
  assert.equal(result.error, "invalid_approved_task_execution");
  assert.equal(calls.filter(call => call.kind === "batch").length, 0);
});
