import test from "node:test";
import assert from "node:assert/strict";
import { executeLeasedQaTask } from "../src/agents/qa-lease-dispatcher.js";

const taskId = "123e4567-e89b-42d3-a456-426614174000";
const workflowId = "223e4567-e89b-42d3-a456-426614174000";

function setup({ claimChanges = 1, completionChanges = 1, aiError = null } = {}) {
  const calls = { batches: [], statements: [], ai: 0 };
  const row = {
    objective: "Review password login",
    workflow_id: workflowId,
    input_json: JSON.stringify({ changedFiles: ["src/auth/login.js"], acceptanceCriteria: ["Verify rate limits"] })
  };
  const db = {
    prepare(sql) {
      const entry = {
        sql,
        params: [],
        bind(...params) { this.params = params; return this; },
        async first() { calls.statements.push(this); return row; },
        async run() { return { meta: { changes: 1 } }; }
      };
      calls.statements.push(entry);
      return entry;
    },
    async batch(items) {
      calls.batches.push(items);
      if (calls.batches.length === 1) {
        return [{ meta: { changes: claimChanges } }, { meta: { changes: claimChanges } }];
      }
      return [{ meta: { changes: completionChanges } }, { meta: { changes: completionChanges } }, { meta: { changes: completionChanges } }];
    }
  };
  const AI = {
    async run(model, input) {
      calls.ai++;
      assert.equal(model, "@cf/zai-org/glm-4.7-flash");
      assert.match(input.messages[1].content, /Review password login/);
      if (aiError) throw aiError;
      return { response: JSON.stringify({
        summary: "Reviewed login flow.",
        risks: ["Check CSRF protection"],
        checks: ["Verify rate limits"],
        questions: []
      }) };
    }
  };
  return { env: { RIRI6_DB: db, AI }, calls };
}

test("rejects invalid task or actor before database access", async () => {
  const { env, calls } = setup();
  assert.equal((await executeLeasedQaTask(env, "bad", "owner-1")).error, "invalid_task_id");
  assert.equal((await executeLeasedQaTask(env, taskId, "")).error, "invalid_actor");
  assert.equal(calls.batches.length, 0);
});

test("claims only queued QA tasks and increments attempts under a unique lease", async () => {
  const { env, calls } = setup();
  const result = await executeLeasedQaTask(env, taskId, "owner-1", { nowMs: 1_000, leaseDurationMs: 60_000 });
  assert.equal(result.ok, true);
  assert.equal(result.state, "succeeded");
  assert.equal(calls.ai, 1);
  assert.match(calls.batches[0][0].sql, /agent_id='qa'/);
  assert.match(calls.batches[0][0].sql, /attempt_count=attempt_count\+1/);
  assert.match(calls.batches[0][0].sql, /claim_token/);
  assert.match(calls.batches[1][0].sql, /claim_token=\?4/);
  assert.match(calls.batches[1][0].sql, /lease_expires_at>\?2/);
});

test("does not invoke the model when another worker already claimed the task", async () => {
  const { env, calls } = setup({ claimChanges: 0 });
  const result = await executeLeasedQaTask(env, taskId, "owner-1");
  assert.equal(result.error, "task_not_queued_or_not_qa");
  assert.equal(calls.ai, 0);
  assert.equal(calls.batches.length, 1);
});

test("rejects stale completion when the lease token no longer owns the task", async () => {
  const { env, calls } = setup({ completionChanges: 0 });
  const result = await executeLeasedQaTask(env, taskId, "owner-1");
  assert.equal(result.error, "task_lease_lost_before_completion");
  assert.equal(calls.ai, 1);
});

test("stores only a normalized error code when model execution fails", async () => {
  const { env, calls } = setup({ aiError: new Error("provider error token=private") });
  const result = await executeLeasedQaTask(env, taskId, "owner-1");
  assert.equal(result.state, "failed");
  assert.equal(result.error, "qa_execution_failed");
  const params = calls.batches[1].flatMap(item => item.params);
  assert.doesNotMatch(JSON.stringify(params), /private/);
});

test("does not record model failure if its lease has already expired", async () => {
  const { env, calls } = setup({ completionChanges: 0, aiError: new Error("provider_unavailable") });
  const result = await executeLeasedQaTask(env, taskId, "owner-1");
  assert.equal(result.error, "task_lease_lost_before_failure_record");
  assert.equal(calls.batches.length, 2);
});
