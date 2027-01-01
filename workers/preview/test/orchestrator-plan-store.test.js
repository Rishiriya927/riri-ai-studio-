import test from "node:test";
import assert from "node:assert/strict";
import {
  persistOrchestratorPlan,
  linkOrchestratorPlanTask
} from "../src/agents/orchestrator-plan-store.js";

const plan = {
  summary: "Read-only project validation",
  tasks: [
    { taskId: "developer-check", agentId: "developer", operationId: "inspect_repository", dependsOn: [] },
    { taskId: "github-check", agentId: "github-ops", operationId: "read_branch", dependsOn: ["developer-check"] }
  ]
};

function mockDb({ writes = null, existing = null, existingTasks = [], existingLink = null, linkChanges = 1 } = {}) {
  const calls = [];
  const batches = [];
  return {
    calls,
    batches,
    db: {
      prepare(sql) {
        return { bind(...values) {
          const statement = { sql, values };
          calls.push(statement);
          return {
            ...statement,
            async first() { return sql.includes("SELECT agent_task_id") ? existingLink : existing; },
            async all() { return { results: existingTasks }; },
            async run() { return { success: true, meta: { changes: linkChanges } }; }
          };
        } };
      },
      async batch(statements) {
        batches.push(statements);
        return writes ?? statements.map(() => ({ success: true, meta: { changes: 1 } }));
      }
    }
  };
}

test("persists plan and dependency graph in one bounded D1 batch", async () => {
  const mock = mockDb();
  const result = await persistOrchestratorPlan({ RIRI6_DB: mock.db }, {
    ownerId: "owner-1", projectId: "riri-6", idempotencyKey: "owner-key",
    plan, createdAt: "2026-12-25T10:00:00.000Z"
  });
  assert.equal(result.ok, true);
  assert.equal(result.taskCount, 2);
  assert.equal(mock.batches.length, 1);
  assert.equal(mock.batches[0].length, 3);
  assert.match(mock.batches[0][0].sql, /INSERT INTO orchestrator_plans/);
  assert.match(mock.batches[0][1].sql, /INSERT INTO orchestrator_plan_tasks/);
  assert.equal(mock.batches[0][2].values[4], JSON.stringify(["developer-check"]));
  assert.equal(mock.batches[0][1].values[5], "{}");
});

test("fails closed on incomplete batch persistence", async () => {
  const mock = mockDb({ writes: [{ success: true, meta: { changes: 1 } }] });
  const result = await persistOrchestratorPlan({ RIRI6_DB: mock.db }, {
    ownerId: "owner-1", projectId: "riri-6", idempotencyKey: "owner-key", plan
  });
  assert.equal(result.ok, false);
  assert.equal(result.error, "orchestrator_plan_store_write_failed");
});

test("returns existing identical owner-scoped plan on idempotent retry", async () => {
  const existing = {
    id: "existing-plan", project_id: "riri-6", plan_json: JSON.stringify(plan)
  };
  const mock = mockDb({
    writes: null,
    existing,
    existingTasks: [
      { plan_task_id: "developer-check", input_json: "{}" },
      { plan_task_id: "github-check", input_json: "{}" }
    ]
  });
  mock.db.batch = async () => { throw new Error("unique constraint"); };
  const result = await persistOrchestratorPlan({ RIRI6_DB: mock.db }, {
    ownerId: "owner-1", projectId: "riri-6", idempotencyKey: "owner-key", plan
  });
  assert.equal(result.ok, true);
  assert.equal(result.planId, "existing-plan");
  assert.equal(result.deduplicated, true);
});

test("rejects an idempotent retry when persisted task inputs differ", async () => {
  const existing = {
    id: "existing-plan", project_id: "riri-6", plan_json: JSON.stringify(plan)
  };
  const mock = mockDb({
    writes: null,
    existing,
    existingTasks: [
      { plan_task_id: "developer-check", input_json: JSON.stringify({ changed: true }) },
      { plan_task_id: "github-check", input_json: "{}" }
    ]
  });
  mock.db.batch = async () => { throw new Error("unique constraint"); };
  const result = await persistOrchestratorPlan({ RIRI6_DB: mock.db }, {
    ownerId: "owner-1", projectId: "riri-6", idempotencyKey: "owner-key", plan
  });
  assert.equal(result.ok, false);
  assert.equal(result.status, 409);
  assert.equal(result.error, "orchestrator_plan_conflict");
});

test("links queued task and workflow identifiers only from pending state", async () => {
  const mock = mockDb();
  const result = await linkOrchestratorPlanTask({ RIRI6_DB: mock.db }, {
    planId: "plan-1", planTaskId: "developer-check",
    agentTaskId: "agent-task-1", workflowRunId: "workflow-1"
  });
  assert.equal(result.ok, true);
  assert.match(mock.calls[0].sql, /state IN/);
  assert.match(mock.calls[0].sql, /agent_task_id IS NULL/);
});

test("rejects duplicate or stale task link transitions", async () => {
  const mock = mockDb({ linkChanges: 0 });
  const result = await linkOrchestratorPlanTask({ RIRI6_DB: mock.db }, {
    planId: "plan-1", planTaskId: "developer-check",
    agentTaskId: "agent-task-1", workflowRunId: "workflow-1"
  });
  assert.equal(result.ok, false);
  assert.equal(result.status, 409);
});

test("accepts an identical task link on safe retry", async () => {
  const mock = mockDb({
    linkChanges: 0,
    existingLink: { agent_task_id: "agent-task-1", workflow_run_id: "workflow-1" }
  });
  const result = await linkOrchestratorPlanTask({ RIRI6_DB: mock.db }, {
    planId: "plan-1", planTaskId: "developer-check",
    agentTaskId: "agent-task-1", workflowRunId: "workflow-1"
  });
  assert.equal(result.ok, true);
  assert.equal(result.deduplicated, true);
});


test("reads durable plan and task results only within owner and project scope", async () => {
  const mock = mockDb();
  const originalPrepare = mock.db.prepare.bind(mock.db);
  mock.db.prepare = sql => {
    const prepared = originalPrepare(sql);
    const bound = prepared.bind;
    prepared.bind = (...values) => {
      const statement = bound(...values);
      return {
        ...statement,
        async first() {
          return { id: "plan-1", plan_json: JSON.stringify(plan), status: "running" };
        },
        async all() {
          return { results: [{
            plan_task_id: "developer-check", agent_id: "developer", operation_id: "inspect_repository",
            depends_on_json: "[]", agent_task_id: "task-1", workflow_run_id: "workflow-1",
            state: "succeeded", result_json: JSON.stringify({ status: "completed", evidence: [{ kind: "test", reference: "ci-1" }] })
          }] };
        }
      };
    };
    return prepared;
  };
  const { readOrchestratorPlanState } = await import("../src/agents/orchestrator-plan-store.js");
  const result = await readOrchestratorPlanState({ RIRI6_DB: mock.db }, {
    planId: "plan-1", ownerId: "owner-1", projectId: "riri-6"
  });
  assert.equal(result.ok, true);
  assert.equal(result.plan.id, "plan-1");
  assert.equal(result.tasks[0].state, "succeeded");
  assert.equal(result.tasks[0].result.status, "completed");
  assert.match(mock.calls[0].sql, /owner_id=\?2 AND project_id=\?3/);
});

test("rejects invalid plan scope before database access", async () => {
  const mock = mockDb();
  const { readOrchestratorPlanState } = await import("../src/agents/orchestrator-plan-store.js");
  const result = await readOrchestratorPlanState({ RIRI6_DB: mock.db }, {
    planId: "plan-1", ownerId: "", projectId: "riri-6"
  });
  assert.equal(result.ok, false);
  assert.equal(result.status, 400);
  assert.equal(mock.calls.length, 0);
});

test("recovers a committed queue link after the worker crashes before observing success", async () => {
  let persistedLink = null;
  let firstAttempt = true;
  const calls = [];
  const db = {
    prepare(sql) {
      return { bind(...values) {
        calls.push({ sql, values });
        return {
          async run() {
            if (firstAttempt) {
              firstAttempt = false;
              persistedLink = { agent_task_id: values[0], workflow_run_id: values[1] };
              throw new Error("simulated worker crash after D1 commit");
            }
            return { meta: { changes: 0 } };
          },
          async first() { return persistedLink; }
        };
      } };
    }
  };
  const env = { RIRI6_DB: db };
  const link = {
    planId: "plan-crash", planTaskId: "developer-check",
    agentTaskId: "agent-task-durable", workflowRunId: "workflow-durable"
  };

  const interrupted = await linkOrchestratorPlanTask(env, link);
  assert.equal(interrupted.ok, false);
  assert.equal(interrupted.status, 503);

  // The continuation lease can expire and retry; the exact persisted link is
  // recognized, so the worker does not enqueue or link a second queue record.
  const recovered = await linkOrchestratorPlanTask(env, link);
  assert.equal(recovered.ok, true);
  assert.equal(recovered.deduplicated, true);
  assert.deepEqual(persistedLink, {
    agent_task_id: "agent-task-durable",
    workflow_run_id: "workflow-durable"
  });
  assert.equal(calls.length, 3);
});
