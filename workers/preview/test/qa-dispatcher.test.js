import test from "node:test";
import assert from "node:assert/strict";
import { executeQueuedQaTask } from "../src/agents/qa-dispatcher.js";

const taskId = "123e4567-e89b-42d3-a456-426614174000";

function makeEnv({ claimChanges = 1, row = {
  id: taskId,
  objective: "Review login validation",
  project_id: null,
  workflow_id: "223e4567-e89b-42d3-a456-426614174000",
  input_json: JSON.stringify({ changedFiles: ["src/auth/login.js"], acceptanceCriteria: ["Verify origin validation"] })
}, aiResponse = { response: JSON.stringify({
  summary: "Review completed.",
  risks: ["Missing CSRF verification"],
  checks: ["Verify origin validation"],
  questions: []
}) }, aiError = null } = {}) {
  const calls = { batches: [], statements: [], ai: 0 };
  const db = {
    prepare(sql) {
      const entry = {
        sql,
        params: [],
        bind(...params) { this.params = params; return this; },
        async first() { return row; },
        async run() { return { meta: { changes: 1 } }; }
      };
      calls.statements.push(entry);
      return entry;
    },
    async batch(items) {
      calls.batches.push(items);
      if (calls.batches.length === 1) return [{ meta: { changes: claimChanges } }, { meta: { changes: claimChanges } }];
      return items.map(() => ({ meta: { changes: 1 } }));
    }
  };
  const AI = {
    async run(model, input) {
      calls.ai++;
      if (aiError) throw aiError;
      assert.equal(model, "@cf/zai-org/glm-4.7-flash");
      assert.match(input.messages[1].content, /Review login validation/);
      return aiResponse;
    }
  };
  return { env: { RIRI6_DB: db, AI }, calls };
}

test("rejects malformed task identifiers without touching D1", async () => {
  const { env, calls } = makeEnv();
  const result = await executeQueuedQaTask(env, "not-a-uuid");
  assert.equal(result.error, "invalid_task_id");
  assert.equal(calls.batches.length, 0);
  assert.equal(calls.ai, 0);
});

test("only one dispatcher can claim a queued QA task", async () => {
  const { env, calls } = makeEnv({ claimChanges: 0 });
  const result = await executeQueuedQaTask(env, taskId);
  assert.equal(result.error, "task_not_queued_or_not_qa");
  assert.equal(calls.batches.length, 1);
  assert.equal(calls.ai, 0);
});

test("claims, runs QA model, and persists task, workflow, and audit result", async () => {
  const { env, calls } = makeEnv();
  const result = await executeQueuedQaTask(env, taskId, "owner:test");
  assert.equal(result.ok, true);
  assert.equal(result.state, "succeeded");
  assert.equal(result.result.testsExecuted, false);
  assert.equal(calls.ai, 1);
  assert.equal(calls.batches.length, 2);
  assert.match(calls.batches[0][0].sql, /status = 'queued'/);
  assert.match(calls.batches[1][0].sql, /status = 'succeeded'/);
  assert.match(calls.batches[1][2].sql, /INSERT INTO audit_logs/);
});

test("records model errors as failed task and workflow states", async () => {
  const { env, calls } = makeEnv({ aiError: new Error("provider_unavailable") });
  const result = await executeQueuedQaTask(env, taskId);
  assert.equal(result.ok, false);
  assert.equal(result.state, "failed");
  assert.equal(result.error, "provider_unavailable");
  assert.equal(calls.batches.length, 2);
  assert.match(calls.batches[1][0].sql, /status = 'failed'/);
  assert.match(calls.batches[1][1].sql, /error_code =/);
});

test("rejects missing actor identity before claiming a task", async () => {
  const { env, calls } = makeEnv();
  const result = await executeQueuedQaTask(env, taskId, "");
  assert.equal(result.error, "invalid_actor");
  assert.equal(calls.batches.length, 0);
  assert.equal(calls.ai, 0);
});

test("does not persist arbitrary provider error text", async () => {
  const { env, calls } = makeEnv({ aiError: new Error("provider failed: token=do-not-store-this") });
  const result = await executeQueuedQaTask(env, taskId);
  assert.equal(result.error, "qa_execution_failed");
  const auditInsert = calls.batches[1][2];
  assert.doesNotMatch(JSON.stringify(auditInsert.params), /do-not-store-this/);
});
