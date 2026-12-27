import worker from "../src/index.js";
import test from "node:test";
import assert from "node:assert/strict";
import { handleOrchestratorApi } from "../src/agents/orchestrator-api.js";
import { createSessionCsrfToken } from "../src/auth/csrf-token.js";

const CSRF_KEY = "test-only-hmac-key-long-enough-for-tests";
const COOKIE_VALUE = "__Host-riri6_session=" + "A".repeat(43);
const CSRF_TOKEN = await createSessionCsrfToken({ OWNER_RATE_LIMIT_KEY: CSRF_KEY }, COOKIE_VALUE);

const plan = {
  summary: "Run a safe internal review.",
  tasks: [
    { taskId: "inspect", agentId: "developer", operationId: "inspect_repository", objective: "Inspect the requested change." },
    { taskId: "review", agentId: "security", operationId: "inspect_security", objective: "Review the change.", dependsOn: ["inspect"] }
  ]
};

function request({ origin = "https://app.example.test", cookie = "", body = { plan, projectId: "project-a", idempotencyKey: "plan-test-1" }, method = "POST" } = {}) {
  return new Request("https://worker.example.test/api/orchestrator/plans", {
    method,
    headers: { Origin: origin, Cookie: cookie, "Content-Type": "application/json", ...(cookie ? { "X-CSRF-Token": CSRF_TOKEN } : {}) },
    body: method === "POST" ? JSON.stringify(body) : undefined
  });
}

function envWithSession({ mfaVerified = 1 } = {}) {
  const db = {
    prepare(sql) {
      return {
        bind() {
          return {
            first: async () => sql.includes("owner_sessions")
              ? { owner_id: "owner-1", mfa_verified: mfaVerified }
              : sql.includes("project_owners") ? { allowed: 1 }
              : sql.includes("agent_registry") ? { id: "developer", enabled: 1 } : null,
            run: async () => ({ success: true, meta: { changes: 1 } })
          };
        }
      };
    },
    batch: async statements => statements.map(() => ({ success: true, meta: { changes: 1 } }))
  };
  return { RIRI6_DB: db, OWNER_ID: "owner-1", RIRI6_APP_ORIGIN: "https://app.example.test", OWNER_RATE_LIMIT_KEY: CSRF_KEY };
}

test("rejects untrusted origins before authentication or queue writes", async () => {
  const response = await handleOrchestratorApi(request({ origin: "https://attacker.example" }), envWithSession());
  assert.equal(response.status, 403);
  assert.equal((await response.json()).error, "origin_not_allowed");
});

test("rejects an owner session without verified MFA", async () => {
  const response = await handleOrchestratorApi(request({ cookie: "__Host-riri6_session=" + "A".repeat(43) }), envWithSession({ mfaVerified: 0 }));
  assert.equal(response.status, 401);
  assert.equal((await response.json()).error, "authentication_required");
});

test("requires a valid owner session", async () => {
  const response = await handleOrchestratorApi(request(), envWithSession());
  assert.equal(response.status, 401);
  assert.equal((await response.json()).error, "authentication_required");
});

test("queues only first-wave tasks and reports dependencies as pending", async () => {
  const token = "A".repeat(43);
  const response = await handleOrchestratorApi(request({ cookie: "__Host-riri6_session=" + token }), envWithSession());
  const body = await response.json();
  assert.equal(response.status, 202);
  assert.equal(body.ok, true);
  assert.equal(typeof body.planId, "string");
  assert.equal(body.planState, "queued");
  assert.equal(body.queued.length, 1);
  assert.equal(body.queued[0].agentId, "developer");
  assert.deepEqual(body.pending, []);
  assert.deepEqual(body.blocked, [{ taskId: "review", reason: "agent_runtime_not_available" }]);
});

test("rejects plan intake without an explicit project scope", async () => {
  const response = await handleOrchestratorApi(request({
    cookie: "__Host-riri6_session=" + "A".repeat(43),
    body: { plan, idempotencyKey: "unscoped-plan" }
  }), envWithSession());
  assert.equal(response.status, 400);
  assert.equal((await response.json()).error, "invalid_project_id");
});

test("does not queue a plan for a project outside the authenticated owner's scope", async () => {
  let queueWrites = 0;
  const env = envWithSession();
  env.RIRI6_DB.prepare = sql => ({
    bind() { return { first: async () => sql.includes("owner_sessions")
      ? { owner_id: "owner-1", mfa_verified: 1 }
      : sql.includes("project_owners") ? null : null }; }
  });
  env.RIRI6_DB.batch = async statements => {
    queueWrites += statements.length;
    return statements.map(() => ({ success: true, meta: { changes: 1 } }));
  };
  const response = await handleOrchestratorApi(request({
    cookie: "__Host-riri6_session=" + "A".repeat(43),
    body: { plan, projectId: "banking-app", idempotencyKey: "cross-project-plan" }
  }), env);
  assert.equal(response.status, 404);
  assert.equal((await response.json()).error, "project_not_found");
  assert.equal(queueWrites, 0);
});

test("fails closed when owner project authorization storage is unavailable", async () => {
  const env = envWithSession();
  env.RIRI6_DB.prepare = sql => ({
    bind() { return { first: async () => {
      if (sql.includes("owner_sessions")) return { owner_id: "owner-1", mfa_verified: 1 };
      throw new Error("database unavailable");
    } }; }
  });
  const response = await handleOrchestratorApi(request({
    cookie: "__Host-riri6_session=" + "A".repeat(43)
  }), env);
  assert.equal(response.status, 503);
  assert.equal((await response.json()).error, "project_access_unavailable");
});

test("rejects unknown request fields", async () => {
  const response = await handleOrchestratorApi(request({
    cookie: "__Host-riri6_session=" + "A".repeat(43),
    body: { plan, idempotencyKey: "plan-test-1", adapters: {} }
  }), envWithSession());
  assert.equal(response.status, 400);
  assert.equal((await response.json()).error, "unknown_request_field");
});


import { handleOrchestratorAdvanceApi } from "../src/agents/orchestrator-api.js";

function advanceEnv({ taskState = "succeeded", resultStatus = "completed", evidence = true, projectAllowed = true, claimChanges = 1, reviewTaskState = "pending", reviewUpdatedAt = new Date().toISOString() } = {}) {
  const planDefinition = {
    summary: "Advance verified tasks",
    tasks: [
      { taskId: "inspect", agentId: "developer", operationId: "inspect_repository", objective: "Inspect repository.", dependsOn: [] },
      { taskId: "review", agentId: "github-ops", operationId: "read_branch", objective: "Read the branch.", dependsOn: ["inspect"] }
    ]
  };
  const resultEnvelope = {
    status: resultStatus,
    result: {
      status: resultStatus,
      ...(evidence ? { evidence: [{ kind: "test", reference: "ci-run-verified" }] } : {})
    }
  };
  const statements = [];
  let queueBatchCalls = 0;
  const db = {
    prepare(sql) {
      return {
        bind(...values) {
          statements.push({ sql, values });
          return {
            first: async () => {
              if (sql.includes("owner_sessions")) return { owner_id: "owner-1", mfa_verified: 1 };
              if (sql.includes("project_owners")) return projectAllowed ? { allowed: 1 } : null;
              if (sql.includes("SELECT id, plan_json, status, idempotency_key FROM orchestrator_plans")) {
                return { id: "plan-1", plan_json: JSON.stringify(planDefinition), status: "running", idempotency_key: "owner-key-hash" };
              }
              if (sql.includes("SELECT agent_task_id, workflow_run_id")) return null;
              if (sql.includes("agent_registry")) return { id: "github-ops", enabled: 1 };
              return null;
            },
            all: async () => ({
              results: [
                { plan_task_id: "inspect", agent_id: "developer", operation_id: "inspect_repository", depends_on_json: "[]", agent_task_id: "task-1", workflow_run_id: "wf-1", state: taskState, result_json: JSON.stringify(resultEnvelope), updated_at: new Date().toISOString() },
                { plan_task_id: "review", agent_id: "github-ops", operation_id: "read_branch", depends_on_json: JSON.stringify(["inspect"]), agent_task_id: null, workflow_run_id: null, state: reviewTaskState, result_json: null, updated_at: reviewUpdatedAt }
              ]
            }),
            run: async () => ({
              success: true,
              meta: { changes: sql.includes("UPDATE orchestrator_plan_tasks SET state='running'") ? claimChanges : 1 }
            })
          };
        }
      };
    },
    batch: async entries => {
      queueBatchCalls += 1;
      return entries.map(() => ({ success: true, meta: { changes: 1 } }));
    }
  };
  return {
    env: { RIRI6_DB: db, OWNER_ID: "owner-1", RIRI6_APP_ORIGIN: "https://app.example.test", OWNER_RATE_LIMIT_KEY: CSRF_KEY },
    statements,
    get queueBatchCalls() { return queueBatchCalls; }
  };
}

function advanceRequest({ origin = "https://app.example.test", cookie = "__Host-riri6_session=" + "A".repeat(43), body = { projectId: "project-a" } } = {}) {
  return new Request("https://worker.example.test/api/orchestrator/plans/plan-1/advance", {
    method: "POST",
    headers: { Origin: origin, Cookie: cookie, "Content-Type": "application/json", "X-CSRF-Token": CSRF_TOKEN },
    body: JSON.stringify(body)
  });
}

test("advances one dependent task only after evidence-backed completion", async () => {
  const { env, statements } = advanceEnv();
  const response = await handleOrchestratorAdvanceApi(advanceRequest(), env, "plan-1");
  const body = await response.json();
  assert.equal(response.status, 202);
  assert.equal(body.queued.length, 1);
  assert.equal(body.queued[0].taskId, "review");
  assert.equal(body.queued[0].agentId, "github-ops");
  assert.ok(statements.some(entry => entry.sql.includes("UPDATE orchestrator_plan_tasks")));
});

test("does not advance after partial or failed task results", async () => {
  for (const resultStatus of ["partial", "failed"]) {
    const { env } = advanceEnv({ taskState: resultStatus === "partial" ? "running" : "failed", resultStatus });
    const response = await handleOrchestratorAdvanceApi(advanceRequest(), env, "plan-1");
    const body = await response.json();
    assert.equal(response.status, 200);
    assert.equal(body.queued.length, 0);
  }
});

test("does not advance a succeeded result without evidence", async () => {
  const { env } = advanceEnv({ evidence: false });
  const response = await handleOrchestratorAdvanceApi(advanceRequest(), env, "plan-1");
  assert.equal(response.status, 409);
  assert.equal((await response.json()).error, "invalid_orchestrator_task_result");
});

test("rejects advance requests outside the owner's project scope", async () => {
  const { env } = advanceEnv({ projectAllowed: false });
  const response = await handleOrchestratorAdvanceApi(advanceRequest(), env, "plan-1");
  assert.equal(response.status, 404);
  assert.equal((await response.json()).error, "project_not_found");
});

test("rejects untrusted origin before any database access", async () => {
  const { env, statements } = advanceEnv();
  const response = await handleOrchestratorAdvanceApi(
    advanceRequest({ origin: "https://attacker.example" }), env, "plan-1"
  );
  assert.equal(response.status, 403);
  assert.equal(statements.length, 0);
});


test("does not enqueue when a concurrent request already won the task claim", async () => {
  const fixture = advanceEnv({ claimChanges: 0 });
  const response = await handleOrchestratorAdvanceApi(advanceRequest(), fixture.env, "plan-1");
  assert.equal(response.status, 409);
  assert.equal((await response.json()).error, "orchestrator_task_claim_conflict");
  assert.equal(fixture.queueBatchCalls, 0);
});


test("reclaims an expired unlinked running task after a worker crash", async () => {
  const stale = new Date(Date.now() - 5 * 60 * 1000).toISOString();
  const fixture = advanceEnv({ reviewTaskState: "running", reviewUpdatedAt: stale });
  const response = await handleOrchestratorAdvanceApi(advanceRequest(), fixture.env, "plan-1");
  const body = await response.json();
  assert.equal(response.status, 202);
  assert.equal(body.queued.length, 1);
  assert.equal(body.queued[0].taskId, "review");
  const claim = fixture.statements.find(entry => entry.sql.includes("UPDATE orchestrator_plan_tasks SET state='running'"));
  assert.ok(claim);
  assert.equal(claim.values[3], stale);
});

test("does not reclaim a fresh unlinked running task before its lease expires", async () => {
  const fresh = new Date().toISOString();
  const fixture = advanceEnv({ reviewTaskState: "running", reviewUpdatedAt: fresh });
  const response = await handleOrchestratorAdvanceApi(advanceRequest(), fixture.env, "plan-1");
  const body = await response.json();
  assert.equal(response.status, 200);
  assert.equal(body.queued.length, 0);
  assert.equal(fixture.queueBatchCalls, 0);
});


test("Worker entry point routes orchestrator plan advance requests", async () => {
  const request = new Request("https://worker.example.test/api/orchestrator/plans/plan-123/advance", {
    method: "POST",
    headers: {
      Origin: "https://app.example.test",
      "Content-Type": "application/json"
    },
    body: JSON.stringify({ projectId: "project-a" })
  });
  const response = await worker.fetch(request, {
    RIRI6_APP_ORIGIN: "https://app.example.test"
  });
  assert.equal(response.status, 503);
  assert.deepEqual(await response.json(), {
    ok: false,
    error: "service_unavailable"
  });
});
