import test from "node:test";
import assert from "node:assert/strict";
import { persistTaskResult } from "../src/agents/task-result-store.js";

function mockDb(changes = [1, 1, 1, 0]) {
  const calls = [];
  return {
    calls,
    db: {
      prepare(sql) {
        return { bind(...values) { return { sql, values }; } };
      },
      async batch(statements) {
        calls.push(statements);
        return statements.map((_, i) => ({ success: true, meta: { changes: changes[i] ?? 0 } }));
      }
    }
  };
}

const args = {
  taskId: "task-1",
  workflowId: "workflow-1",
  projectId: "project-a",
  agentId: "developer",
  actorId: "owner-1",
  claimToken: "claim-token-1",
  leaseExpiresAt: "2026-12-22T12:02:00.000Z",
  recordedAt: "2026-12-22T12:00:00.000Z",
  result: { status: "completed", summary: "Tests passed.", evidence: [{ kind: "test", reference: "ci-run-1" }] }
};

test("persists task, workflow and audit record using existing columns and state guards", async () => {
  const mock = mockDb();
  const saved = await persistTaskResult({ RIRI6_DB: mock.db }, args);
  assert.equal(saved.ok, true);
  assert.equal(saved.state, "succeeded");
  assert.equal(mock.calls.length, 1);
  assert.equal(mock.calls[0].length, 4);
  assert.match(mock.calls[0][3].sql, /UPDATE orchestrator_plan_tasks/);
  assert.equal(saved.planTaskUpdated, false);
  assert.match(mock.calls[0][0].sql, /claim_token=\?8/);
  assert.equal(mock.calls[0][0].values[7], "claim-token-1");
  assert.equal(mock.calls[0][0].values[8], "2026-12-22T12:02:00.000Z");
  assert.match(mock.calls[0][0].sql, /lease_expires_at>\?4/);
  assert.match(mock.calls[0][0].sql, /project_id=\?7/);
  assert.equal(mock.calls[0][0].values[6], "project-a");
  assert.match(mock.calls[0][1].sql, /claim_token=\?7/);
  assert.match(mock.calls[0][1].sql, /lease_expires_at>\?3/);
  assert.match(mock.calls[0][1].sql, /claim_token=NULL/);
  assert.match(mock.calls[0][1].sql, /project_id=\?5/);
  assert.equal(mock.calls[0][1].values[4], "project-a");
  assert.match(mock.calls[0][0].sql, /status='running'/);
  assert.match(mock.calls[0][0].sql, /result_json/);
  assert.match(mock.calls[0][1].sql, /workflow_runs/);
  assert.match(mock.calls[0][2].sql, /INSERT INTO audit_logs.*SELECT.*WHERE EXISTS/s);
  assert.equal(mock.calls[0][2].values[5], "project-a");
  assert.equal(mock.calls[0][2].values[7], "workflow-1");
  assert.match(mock.calls[0][2].values[3], /"projectId":"project-a"/);
});

test("rejects stale state and conditional audit does not claim a persisted result", async () => {
  const mock = mockDb([0, 1, 0]);
  const saved = await persistTaskResult({ RIRI6_DB: mock.db }, args);
  assert.equal(saved.ok, false);
  assert.equal(saved.status, 409);
  assert.equal(saved.error, "task_state_conflict");
});

test("rejects invalid evidence or actor before any database write", async () => {
  const mock = mockDb();
  const invalidEvidence = await persistTaskResult({ RIRI6_DB: mock.db }, { ...args, result: { status: "completed", summary: "Missing evidence", evidence: [] } });
  assert.equal(invalidEvidence.ok, false);
  assert.equal(invalidEvidence.status, 400);
  const invalidProject = await persistTaskResult({ RIRI6_DB: mock.db }, { ...args, projectId: "" });
  assert.equal(invalidProject.error, "invalid_result_project");
  const invalidActor = await persistTaskResult({ RIRI6_DB: mock.db }, { ...args, actorId: "" });
  assert.equal(invalidActor.ok, false);
  assert.equal(invalidActor.error, "invalid_result_actor");
  assert.equal(mock.calls.length, 0);
});

test("fails closed when database binding is unavailable", async () => {
  const saved = await persistTaskResult({}, args);
  assert.equal(saved.ok, false);
  assert.equal(saved.status, 503);
});

test("rejects an expired or missing claim fence before any database write", async () => {
  const mock = mockDb();
  const expired = await persistTaskResult({ RIRI6_DB: mock.db }, { ...args, leaseExpiresAt: "2026-12-22T11:59:59.000Z" });
  assert.equal(expired.ok, false);
  assert.equal(expired.error, "task_claim_fence_invalid_or_expired");
  const missing = await persistTaskResult({ RIRI6_DB: mock.db }, { ...args, claimToken: "" });
  assert.equal(missing.ok, false);
  assert.equal(missing.error, "task_claim_fence_invalid_or_expired");
  assert.equal(mock.calls.length, 0);
});


test("persists bounded patch draft artifacts in existing owner-readable result_json columns", async () => {
  const mock = mockDb();
  const draft = {
    patch: "diff --git a/workers/preview/src/example.js b/workers/preview/src/example.js\\n--- a/workers/preview/src/example.js\\n+++ b/workers/preview/src/example.js\\n@@ -1 +1 @@\\n-old\\n+new\\n",
    filesChanged: ["workers/preview/src/example.js"]
  };
  const saved = await persistTaskResult({ RIRI6_DB: mock.db }, {
    ...args,
    result: { status: "partial", summary: "Draft awaits owner review.", evidence: [], patchDraft: draft }
  });
  assert.equal(saved.ok, true);
  const taskResult = JSON.parse(mock.calls[0][1].values[1]);
  const workflowResult = JSON.parse(mock.calls[0][0].values[1]);
  assert.deepEqual(taskResult.result.patchDraft, draft);
  assert.deepEqual(workflowResult.result.patchDraft, draft);
  assert.equal(taskResult.taskStatus, "running");
  assert.match(mock.calls[0][2].values[3], /"resultStatus":"partial"/);
});
