import test from "node:test";
import assert from "node:assert/strict";
import { persistTaskResult } from "../src/agents/task-result-store.js";

function mockDb(changes = [1, 1]) {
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
  agentId: "developer",
  recordedAt: "2026-12-22T12:00:00.000Z",
  result: { status: "completed", summary: "Tests passed.", evidence: [{ kind: "test", reference: "ci-run-1" }] }
};

test("persists task and workflow result using existing columns and running-state guards", async () => {
  const mock = mockDb();
  const saved = await persistTaskResult({ RIRI6_DB: mock.db }, args);
  assert.equal(saved.ok, true);
  assert.equal(saved.state, "succeeded");
  assert.equal(mock.calls.length, 1);
  assert.match(mock.calls[0][0].sql, /status='running'/);
  assert.match(mock.calls[0][0].sql, /result_json/);
  assert.match(mock.calls[0][1].sql, /workflow_runs/);
});

test("rejects stale state if either guarded update changes no row", async () => {
  const mock = mockDb([0, 1]);
  const saved = await persistTaskResult({ RIRI6_DB: mock.db }, args);
  assert.equal(saved.ok, false);
  assert.equal(saved.status, 409);
  assert.equal(saved.error, "task_state_conflict");
});

test("rejects invalid evidence before any database write", async () => {
  const mock = mockDb();
  const saved = await persistTaskResult({ RIRI6_DB: mock.db }, { ...args, result: { status: "completed", summary: "Missing evidence", evidence: [] } });
  assert.equal(saved.ok, false);
  assert.equal(saved.status, 400);
  assert.equal(mock.calls.length, 0);
});

test("fails closed when database binding is unavailable", async () => {
  const saved = await persistTaskResult({}, args);
  assert.equal(saved.ok, false);
  assert.equal(saved.status, 503);
});