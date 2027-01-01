import test from "node:test";
import assert from "node:assert/strict";
import { enqueueAgentTask } from "../src/agents/task-queue.js";

function fakeDb({ enabled = 1, existing = null } = {}) {
  const calls = [];
  const db = {
    calls,
    prepare(sql) {
      const statement = {
        sql,
        values: [],
        bind(...values) { this.values = values; return this; },
        async first() {
          calls.push({ kind: "first", sql, values: this.values });
          if (sql.includes("FROM agent_registry")) return { id: "qa", enabled };
          if (sql.includes("FROM workflow_runs w")) return existing;
          return null;
        }
      };
      return statement;
    },
    async batch(statements) {
      calls.push({ kind: "batch", statements });
      return statements.map(() => ({ success: true }));
    }
  };
  return db;
}

test("does not enqueue when actor is missing", async () => {
  const db = fakeDb();
  const result = await enqueueAgentTask({ RIRI6_DB: db }, "", {
    agentId: "qa", operationId: "prepare_test_plan", actionType: "read_repository", requiresApproval: false, objective: "test", idempotencyKey: "k1"
  });
  assert.equal(result.status, 401);
  assert.equal(db.calls.length, 0);
});

test("does not enqueue disabled agents", async () => {
  const db = fakeDb({ enabled: 0 });
  const result = await enqueueAgentTask({ RIRI6_DB: db }, "owner-1", {
    projectId: "project-a", agentId: "qa", operationId: "prepare_test_plan", actionType: "read_repository", requiresApproval: false, objective: "test", idempotencyKey: "k2"
  }, async () => true);
  assert.equal(result.error, "agent_not_enabled");
  assert.equal(db.calls.some(call => call.kind === "batch"), false);
});

test("writes task, workflow and audit together for an enabled agent", async () => {
  const db = fakeDb({ enabled: 1 });
  const result = await enqueueAgentTask({ RIRI6_DB: db }, "owner-1", {
    projectId: "project-a", agentId: "qa", operationId: "prepare_test_plan", actionType: "read_repository", requiresApproval: false, objective: "Run a test", input: { branch: "riri-6.0-development" },
    idempotencyKey: "k3"
  }, async () => true);
  assert.equal(result.ok, true);
  assert.equal(result.status, 202);
  assert.equal(result.state, "queued");
  const batch = db.calls.find(call => call.kind === "batch");
  assert.equal(batch.statements.length, 3);
  assert.match(batch.statements[0].sql, /INSERT INTO agent_tasks/);
  assert.match(batch.statements[1].sql, /INSERT INTO workflow_runs/);
  assert.match(batch.statements[2].sql, /INSERT INTO audit_logs/);
  const persisted = JSON.parse(batch.statements[1].values[6]);
  assert.equal(persisted.__ririTaskPolicy.operationId, "prepare_test_plan");
  assert.equal(persisted.__ririTaskPolicy.actionType, "read_repository");
  assert.deepEqual(persisted.input, { branch: "riri-6.0-development" });
});

test("returns existing task only when idempotency retry matches exact immutable request", async () => {
  const inputJson = JSON.stringify({
    __ririTaskPolicy: { operationId: "prepare_test_plan", actionType: "read_repository", requiresApproval: false },
    input: {}
  });
  const db = fakeDb({
    enabled: 1,
    existing: {
      workflow_id: "wf-existing", workflow_project_id: "project-a", input_json: inputJson,
      task_id: "task-existing", task_project_id: "project-a", agent_id: "qa",
      objective: "Run a test", status: "queued"
    }
  });
  db.batch = async () => { throw new Error("unique constraint"); };
  const result = await enqueueAgentTask({ RIRI6_DB: db }, "owner-1", {
    projectId: "project-a", agentId: "qa", operationId: "prepare_test_plan", actionType: "read_repository",
    requiresApproval: false, objective: "Run a test", idempotencyKey: "same-key"
  }, async () => true);
  assert.equal(result.deduplicated, true);
  assert.equal(result.taskId, "task-existing");
  assert.equal(result.workflowId, "wf-existing");
});

test("rejects an idempotency collision for a different project or task payload", async () => {
  const inputJson = JSON.stringify({
    __ririTaskPolicy: { operationId: "prepare_test_plan", actionType: "read_repository", requiresApproval: false },
    input: {}
  });
  const db = fakeDb({
    enabled: 1,
    existing: {
      workflow_id: "wf-existing", workflow_project_id: "other-project", input_json: inputJson,
      task_id: "task-existing", task_project_id: "other-project", agent_id: "qa",
      objective: "Run a test", status: "queued"
    }
  });
  db.batch = async () => { throw new Error("unique constraint"); };
  const result = await enqueueAgentTask({ RIRI6_DB: db }, "owner-1", {
    projectId: "project-a", agentId: "qa", operationId: "prepare_test_plan", actionType: "read_repository",
    requiresApproval: false, objective: "Run a test", idempotencyKey: "same-key"
  }, async () => true);
  assert.deepEqual(result, { ok: false, status: 409, error: "task_idempotency_conflict" });
});


test("rejects project tasks before any write when project authorization is denied", async () => {
  const db = fakeDb({ enabled: 1 });
  const result = await enqueueAgentTask(
    { RIRI6_DB: db },
    "owner-1",
    { agentId: "qa", operationId: "prepare_test_plan", actionType: "read_repository", requiresApproval: false, objective: "Review project", projectId: "private-project", idempotencyKey: "k-project-denied" },
    async () => false
  );
  assert.deepEqual(result, { ok: false, status: 404, error: "project_not_found" });
  assert.equal(db.calls.some(call => call.kind === "batch"), false);
});

test("does not write when project authorization cannot be completed", async () => {
  const db = fakeDb({ enabled: 1 });
  await assert.rejects(
    enqueueAgentTask(
      { RIRI6_DB: db },
      "owner-1",
      { agentId: "qa", operationId: "prepare_test_plan", actionType: "read_repository", requiresApproval: false, objective: "Review project", projectId: "private-project", idempotencyKey: "k-project-error" },
      async () => { throw new Error("private authorization detail"); }
    ),
    /private authorization detail/
  );
  assert.equal(db.calls.some(call => call.kind === "batch"), false);
});

test("propagates a queue write failure when no idempotent task exists", async () => {
  const db = fakeDb({ enabled: 1, existing: null });
  db.batch = async () => { throw new Error("private database detail"); };
  await assert.rejects(
    enqueueAgentTask({ RIRI6_DB: db }, "owner-1", {
      projectId: "project-a", agentId: "qa", operationId: "prepare_test_plan", actionType: "read_repository", requiresApproval: false, objective: "Run a test", idempotencyKey: "k-db-failure"
    }, async () => true),
    /task_queue_write_failed/
  );
});

test("rejects unscoped tasks before database access", async () => {
  const db = fakeDb({ enabled: 1 });
  const result = await enqueueAgentTask({ RIRI6_DB: db }, "owner-1", {
    agentId: "qa", operationId: "prepare_test_plan", actionType: "read_repository",
    requiresApproval: false, objective: "Unscoped task", idempotencyKey: "no-project"
  }, async () => true);
  assert.equal(result.error, "invalid_task");
  assert.equal(db.calls.length, 0);
});

test("always authorizes the project before querying agent registry", async () => {
  const db = fakeDb({ enabled: 1 });
  const result = await enqueueAgentTask({ RIRI6_DB: db }, "owner-1", {
    agentId: "qa", operationId: "prepare_test_plan", actionType: "read_repository",
    requiresApproval: false, objective: "Scoped task", projectId: "project-a", idempotencyKey: "project-ok"
  }, async (_actor, projectId) => projectId === "project-a");
  assert.equal(result.ok, true);
  assert.equal(db.calls.some(call => call.sql?.includes("FROM agent_registry")), true);
  const batch = db.calls.find(call => call.kind === "batch");
  assert.equal(batch.statements[0].values[1], "project-a");
  assert.equal(batch.statements[1].values[1], "project-a");
});


test("rejects queue writes without a stable idempotency key", async () => {
  const db = fakeDb({ enabled: 1 });
  const result = await enqueueAgentTask({ RIRI6_DB: db }, "owner-1", {
    projectId: "project-a", agentId: "qa", operationId: "prepare_test_plan",
    actionType: "read_repository", requiresApproval: false, objective: "Run a test"
  }, async () => true);
  assert.deepEqual(result, { ok: false, status: 400, error: "invalid_task" });
  assert.equal(db.calls.length, 0);
});


test("atomically creates an awaiting-approval task, workflow, approval, event and audit", async () => {
  const db = fakeDb({ enabled: 1 });
  const result = await enqueueAgentTask({ RIRI6_DB: db }, "owner-1", {
    projectId: "project-a",
    agentId: "developer",
    operationId: "draft_patch",
    actionType: "draft_patch",
    requiresApproval: true,
    objective: "Prepare a code change",
    input: { files: ["src/api.js"] },
    idempotencyKey: "approval-required-task"
  }, async () => true);
  assert.equal(result.ok, true);
  assert.equal(result.status, 202);
  assert.equal(result.state, "awaiting_approval");
  assert.equal(result.approvalStatus, "pending");
  assert.ok(result.approvalId);
  const batch = db.calls.find(call => call.kind === "batch");
  assert.equal(batch.statements.length, 5);
  assert.equal(batch.statements[0].values[4], "awaiting_approval");
  assert.equal(batch.statements[1].values[4], "waiting_approval");
  assert.match(batch.statements[2].sql, /INSERT INTO approvals/);
  assert.match(batch.statements[3].sql, /INSERT INTO approval_events/);
  assert.equal(batch.statements[4].values[2], "agent_task_approval_requested");
  assert.equal(batch.statements[2].values[1], result.taskId);
  assert.equal(batch.statements[2].values[8], "project-a");
  assert.equal(batch.statements[2].values[9], result.requestFingerprint);
});

test("rejects same-project idempotency collisions when immutable task payload differs", async () => {
  const inputJson = JSON.stringify({
    __ririTaskPolicy: { operationId: "prepare_test_plan", actionType: "read_repository", requiresApproval: false },
    input: {}
  });
  const existing = {
    workflow_id: "wf-existing", workflow_project_id: "project-a", input_json: inputJson,
    task_id: "task-existing", task_project_id: "project-a", agent_id: "qa",
    objective: "Original objective", status: "queued"
  };
  const db = fakeDb({ enabled: 1, existing });
  let batchAttempted = false;
  db.batch = async () => { batchAttempted = true; throw new Error("unique constraint"); };
  const result = await enqueueAgentTask({ RIRI6_DB: db }, "owner-1", {
    projectId: "project-a", agentId: "qa", operationId: "prepare_test_plan", actionType: "read_repository",
    requiresApproval: false, objective: "Different objective", idempotencyKey: "same-key"
  }, async () => true);
  assert.deepEqual(result, { ok: false, status: 409, error: "task_idempotency_conflict" });
  assert.equal(batchAttempted, true);
});
