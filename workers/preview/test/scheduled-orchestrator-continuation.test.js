import test from "node:test";
import { resolveNextOrchestratorWave } from "../src/agents/orchestrator-wave.js";
import assert from "node:assert/strict";
import { runScheduledOrchestratorContinuation, isScheduledContinuationTaskClaimable, claimScheduledContinuationTask, buildOrchestratorWaveResults } from "../src/agents/scheduled-orchestrator-continuation.js";

function env({ enabled = false, owner = true, dbFails = false } = {}) {
  const calls = [];
  return {
    OWNER_ID: "owner-1",
    AGENT_PLAN_CONTINUATION_ENABLED: enabled ? "true" : "false",
    AGENT_SCHEDULED_EXECUTION_ENABLED: "true",
    AGENT_READONLY_EXECUTION_ENABLED: "true",
    RIRI6_DB: { calls, prepare(sql) { return { bind(...args) { return {
      async first() { calls.push({ sql, args }); if (dbFails) throw Error("db"); return sql.includes("project_owners") && owner ? { allowed: 1 } : null; },
      async all() { calls.push({ sql, args }); if (dbFails) throw Error("db"); return { results: [] }; }
    }; } }; } }
  };
}

test("continuation is disabled by default", async () => {
  const e = env();
  const result = await runScheduledOrchestratorContinuation(e);
  assert.equal(result.state, "disabled");
  assert.equal(e.RIRI6_DB.calls.length, 0);
});

test("continuation requires an explicit owner mapping", async () => {
  const result = await runScheduledOrchestratorContinuation(env({ enabled: true, owner: false }));
  assert.equal(result.state, "blocked");
  assert.equal(result.error, "continuation_owner_scope_required");
});

test("continuation fails closed when plan storage is unavailable", async () => {
  const result = await runScheduledOrchestratorContinuation(env({ enabled: true, dbFails: true }));
  assert.equal(result.state, "failed");
  assert.equal(result.error, "scheduled_orchestrator_continuation_failed");
});

test("continuation enforces a bounded plan scan", async () => {
  const result = await runScheduledOrchestratorContinuation(env({ enabled: true }), { maxPlans: 3 });
  assert.equal(result.state, "blocked");
  assert.equal(result.error, "continuation_configuration_invalid");
});

const clock = Date.parse("2027-01-01T12:10:00.000Z");
const safeTask = { agentId: "developer", operationId: "inspect_repository", requiresApproval: false };
test("reclaims a stale unlinked running task after its lease expires", () => {
  assert.equal(isScheduledContinuationTaskClaimable(safeTask, {
    state: "running", updatedAt: "2027-01-01T12:07:59.000Z", agentTaskId: null, workflowId: null
  }, clock), true);
});
test("does not reclaim a fresh unlinked running task", () => {
  assert.equal(isScheduledContinuationTaskClaimable(safeTask, {
    state: "running", updatedAt: "2027-01-01T12:08:01.000Z", agentTaskId: null, workflowId: null
  }, clock), false);
});
test("does not reclaim a task already linked to a queue task or workflow", () => {
  assert.equal(isScheduledContinuationTaskClaimable(safeTask, {
    state: "running", updatedAt: "2027-01-01T11:00:00.000Z", agentTaskId: "task-1", workflowId: null
  }, clock), false);
});
test("never claims an approval-required operation", () => {
  const approvalTask = { agentId: "developer", operationId: "draft_patch", requiresApproval: true };
  assert.equal(isScheduledContinuationTaskClaimable(approvalTask, {
    state: "pending", updatedAt: "2027-01-01T12:00:00.000Z", agentTaskId: null, workflowId: null
  }, clock), false);
});
test("never claims an untrusted operation", () => {
  assert.equal(isScheduledContinuationTaskClaimable({
    agentId: "developer", operationId: "deploy_production", requiresApproval: false
  }, { state: "pending", agentTaskId: null, workflowId: null }, clock), false);
});

test("atomic claim permits only one concurrent claimant", async () => {
  let state = "pending";
  let updatedAt = "2027-01-01T12:00:00.000Z";
  const db = { prepare() { return { bind(...args) { return { async run() {
    if (state !== "pending" || updatedAt !== args[3]) return { meta: { changes: 0 } };
    state = "running"; updatedAt = args[0];
    return { meta: { changes: 1 } };
  } }; } }; } };
  const observed = { state: "pending", updatedAt, agentTaskId: null, workflowId: null };
  const claims = await Promise.all([
    claimScheduledContinuationTask(db, { planId: "p1", taskId: "t1", task: safeTask, observed, timestamp: "2027-01-01T12:01:00.000Z", nowMs: clock }),
    claimScheduledContinuationTask(db, { planId: "p1", taskId: "t1", task: safeTask, observed, timestamp: "2027-01-01T12:01:01.000Z", nowMs: clock })
  ]);
  assert.deepEqual(claims.map(x => x.meta.changes).sort(), [0, 1]);
});


test("atomic claim refuses an untrusted operation even when the row is pending", async () => {
  let writes = 0;
  const db = { prepare() { return { bind() { return { async run() { writes++; return { meta: { changes: 1 } }; } }; } }; } };
  const result = await claimScheduledContinuationTask(db, {
    planId: "p1", taskId: "unsafe", task: { agentId: "developer", operationId: "deploy_production" },
    observed: { state: "pending", updatedAt: "2027-01-01T12:00:00.000Z", agentTaskId: null, workflowId: null },
    timestamp: "2027-01-01T12:01:00.000Z", nowMs: clock
  });
  assert.equal(result.meta.changes, 0);
  assert.equal(writes, 0);
});

test("atomically reclaims only the observed stale running lease", async () => {
  const calls = [];
  const db = { prepare(sql) { return { bind(...args) { return { async run() {
    calls.push({ sql, args });
    return { meta: { changes: 1 } };
  } }; } }; } };
  const observed = {
    state: "running", updatedAt: "2027-01-01T12:07:59.000Z",
    agentTaskId: null, workflowId: null
  };
  const result = await claimScheduledContinuationTask(db, {
    planId: "p1", taskId: "stale-1", task: safeTask, observed,
    timestamp: "2027-01-01T12:10:00.000Z", nowMs: clock
  });
  assert.equal(result.meta.changes, 1);
  assert.equal(calls.length, 1);
  assert.ok(calls[0].sql.includes("state='running' AND updated_at=?4 AND updated_at<=?5"));
  assert.match(calls[0].sql, /agent_task_id IS NULL AND workflow_run_id IS NULL/);
  assert.deepEqual(calls[0].args, [
    "2027-01-01T12:10:00.000Z", "p1", "stale-1",
    observed.updatedAt, "2027-01-01T12:08:00.000Z"
  ]);
});


test("preserves the persisted result envelope so verified evidence releases the next wave", () => {
  const envelope = {
    schemaVersion: 1,
    status: "completed",
    taskStatus: "succeeded",
    result: { status: "completed", evidence: [{ kind: "test", reference: "ci-run-42" }] }
  };
  const results = buildOrchestratorWaveResults([{
    taskId: "dev", state: "succeeded", result: envelope
  }]);
  assert.deepEqual(results, [{ taskId: "dev", status: "succeeded", result: envelope.result }]);
  const wave = resolveNextOrchestratorWave({ plan: { tasks: [ { taskId: "dev", agentId: "developer", dependsOn: [] }, { taskId: "github", agentId: "github-ops", dependsOn: ["dev"] } ] }, results });
  assert.deepEqual(wave.ready.map(task => task.taskId), ["github"]);
});


test("scheduled continuation queues the next evidence-verified dependency wave exactly once", async () => {
  const plan = {
    summary: "Continue the verified development workflow",
    tasks: [
      { taskId: "dev-1", agentId: "developer", operationId: "inspect_repository", objective: "Inspect the repository", dependsOn: [] },
      { taskId: "dev-2", agentId: "developer", operationId: "inspect_repository", objective: "Inspect the next dependency", dependsOn: ["dev-1"] }
    ]
  };
  const envelope = {
    schemaVersion: 1,
    status: "completed",
    taskStatus: "succeeded",
    result: { status: "completed", evidence: [{ kind: "test", reference: "verified-ci-run" }] }
  };
  const storedRows = [
    {
      plan_task_id: "dev-1", agent_id: "developer", operation_id: "inspect_repository",
      depends_on_json: "[]", input_json: "{}", agent_task_id: "agent-task-1",
      workflow_run_id: "workflow-1", state: "succeeded",
      result_json: JSON.stringify(envelope), updated_at: "2027-01-01T12:00:00.000Z"
    },
    {
      plan_task_id: "dev-2", agent_id: "developer", operation_id: "inspect_repository",
      depends_on_json: "[\"dev-1\"]", input_json: "{\"scope\":\"next-wave\"}",
      agent_task_id: null, workflow_run_id: null, state: "pending",
      result_json: null, updated_at: "2027-01-01T12:01:00.000Z"
    }
  ];
  const calls = [];
  const db = {
    prepare(sql) {
      return {
        bind(...args) {
          return {
            async first() {
              calls.push({ kind: "first", sql, args });
              if (sql.includes("project_owners")) return { allowed: 1 };
              if (sql.includes("SELECT id, plan_json")) {
                return { id: "plan-1", plan_json: JSON.stringify(plan), status: "running", idempotency_key: "plan-key" };
              }
              return null;
            },
            async all() {
              calls.push({ kind: "all", sql, args });
              if (sql.includes("FROM orchestrator_plans")) return { results: [{ id: "plan-1" }] };
              if (sql.includes("FROM orchestrator_plan_tasks")) return { results: storedRows };
              return { results: [] };
            },
            async run() {
              calls.push({ kind: "run", sql, args });
              return { meta: { changes: 1 } };
            }
          };
        }
      };
    }
  };
  const enqueued = [];
  const result = await runScheduledOrchestratorContinuation({
    ...env({ enabled: true }),
    RIRI6_DB: db
  }, {
    now: () => new Date("2027-01-01T12:10:00.000Z"),
    enqueueTask: async (_env, ownerId, task, authorizeProject) => {
      assert.equal(ownerId, "owner-1");
      assert.equal(await authorizeProject(ownerId, "riri-6"), true);
      enqueued.push(task);
      return { ok: true, taskId: "agent-task-2", workflowId: "workflow-2" };
    }
  });

  assert.deepEqual(result, { ok: true, state: "completed", advanced: 1, queuedCount: 1, blockedCount: 0 });
  assert.equal(enqueued.length, 1);
  assert.equal(enqueued[0].objective, "Inspect the next dependency");
  assert.equal(enqueued[0].operationId, "inspect_repository");
  assert.equal(enqueued[0].idempotencyKey, "plan-key:dev-2");
  assert.ok(calls.some(call => call.kind === "run" && call.sql.includes("UPDATE orchestrator_plan_tasks SET state='running'")));
  assert.ok(calls.some(call => call.kind === "run" && call.sql.includes("SET agent_task_id=?1")));
});


test("propagates partial task outcomes so dependent tasks are not left pending forever", () => {
  const results = buildOrchestratorWaveResults([{
    taskId: "dev-1",
    state: "partial",
    result: { status: "partial", result: { summary: "incomplete" } }
  }]);
  assert.deepEqual(results, [{
    taskId: "dev-1",
    status: "partial",
    result: { status: "partial", result: { summary: "incomplete" } }
  }]);
  const wave = resolveNextOrchestratorWave({
    plan: { tasks: [
      { taskId: "dev-1", agentId: "developer", dependsOn: [] },
      { taskId: "dev-2", agentId: "developer", dependsOn: ["dev-1"] }
    ] },
    results
  });
  assert.deepEqual(wave.ready, []);
  assert.deepEqual(wave.blocked, [{
    taskId: "dev-2", reason: "dependency_not_completed", dependencyTaskId: "dev-1"
  }]);
});
