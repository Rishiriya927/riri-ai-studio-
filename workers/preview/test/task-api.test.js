import test from "node:test";
import assert from "node:assert/strict";
import { handleAgentTaskApi } from "../src/agents/task-api.js";
import { createSessionCsrfToken } from "../src/auth/csrf-token.js";

const ORIGIN = "https://rishiriya927.github.io";
const COOKIE = "__Host-riri6_session=" + "A".repeat(43);
const CSRF_KEY = "test-only-hmac-key-long-enough-for-tests";
const CSRF_TOKEN = await createSessionCsrfToken({ OWNER_RATE_LIMIT_KEY: CSRF_KEY }, COOKIE);

function makeDb({ authenticated = true, mfaVerified = 1, agentEnabled = 1, projectAllowed = true, taskVisible = true, auditVisible = true, fail = false } = {}) {
  const calls = [];
  const db = {
    calls,
    prepare(sql) {
      let params = [];
      calls.push({ sql });
      return {
        bind(...values) { params = values; return this; },
        async first() {
          if (fail) throw new Error("db unavailable");
          if (sql.includes("FROM owner_sessions")) {
            return authenticated ? { owner_id: "owner-1", expires_at: "2099-01-01T00:00:00.000Z", mfa_verified: mfaVerified } : null;
          }
          if (sql.includes("FROM agent_registry")) return { id: params[0], enabled: agentEnabled };
          if (sql.includes("FROM project_owners")) return projectAllowed ? { allowed: 1 } : null;
          if (sql.includes("FROM audit_logs") && sql.includes("agent_task_result_persisted")) {
            return auditVisible ? {
              id: "audit-1", actor_id: params[0], action: "agent_task_result_persisted",
              target_type: "agent_task", target_id: params[1],
              detail_json: JSON.stringify({ workflowId: "workflow-1", agentId: "qa", resultStatus: "completed" }),
              created_at: "2026-12-22T12:00:00.000Z"
            } : null;
          }
          if (sql.includes("FROM agent_tasks t JOIN workflow_runs")) {
            return taskVisible ? {
              id: params[0], agent_id: "qa", objective: "Review API", status: "queued",
              result_json: null, created_at: "2026-12-22T00:00:00Z", updated_at: "2026-12-22T00:00:00Z",
              workflow_id: "workflow-1", workflow_status: "queued", error_code: null, workflow_result_json: null
            } : null;
          }
          return null;
        },
        async run() {
          if (fail) throw new Error("db unavailable");
          return { meta: { changes: 1 } };
        }
      };
    },
    async batch(statements) {
      if (fail) throw new Error("db unavailable");
      calls.push({ batch: statements.length });
      return statements.map(() => ({ success: true }));
    }
  };
  return db;
}

function envFor(options = {}) {
  return {
    RIRI6_DB: makeDb(options),
    OWNER_ID: "owner-1",
    OWNER_RATE_LIMIT_KEY: CSRF_KEY,
    RIRI6_APP_ORIGIN: ORIGIN
  };
}

function request(path, { method = "GET", body, origin = ORIGIN, cookie = COOKIE } = {}) {
  const headers = new Headers();
  if (origin) headers.set("Origin", origin);
  if (cookie) { headers.set("Cookie", cookie); if (method === "POST") headers.set("X-CSRF-Token", CSRF_TOKEN); }
  if (body !== undefined) headers.set("Content-Type", "application/json");
  return new Request("https://preview.example" + path, {
    method, headers, body: body === undefined ? undefined : JSON.stringify(body)
  });
}

const validTask = {
  projectId: "project-a",
  agentId: "qa",
  operationId: "prepare_test_plan",
  objective: "Review the preview API contract",
  input: { changedFiles: ["workers/preview/src/index.js"] },
  idempotencyKey: "qa-api-test-001"
};

test("rejects sessions without verified MFA before queue access", async () => {
  const env = envFor({ mfaVerified: 0 });
  const response = await handleAgentTaskApi(request("/api/agents/tasks", { method: "POST", body: validTask }), env);
  assert.equal(response.status, 401);
  assert.equal(env.RIRI6_DB.calls.some(call => call.batch), false);
});

test("rejects unauthenticated task requests before queue access", async () => {
  const env = envFor({ authenticated: false });
  const response = await handleAgentTaskApi(request("/api/agents/tasks", { method: "POST", body: validTask }), env);
  assert.equal(response.status, 401);
  assert.equal(env.RIRI6_DB.calls.some(call => call.batch), false);
});

test("rejects task submission from an untrusted origin", async () => {
  const env = envFor();
  const response = await handleAgentTaskApi(request("/api/agents/tasks", {
    method: "POST", body: validTask, origin: "https://attacker.example"
  }), env);
  assert.equal(response.status, 403);
  assert.equal(env.RIRI6_DB.calls.some(call => call.batch), false);
});

test("rejects malformed task bodies", async () => {
  const env = envFor();
  const response = await handleAgentTaskApi(request("/api/agents/tasks", {
    method: "POST", body: { ...validTask, agentId: "not-registered" }
  }), env);
  assert.equal(response.status, 400);
});

test("does not enqueue a disabled agent", async () => {
  const env = envFor({ agentEnabled: 0 });
  const response = await handleAgentTaskApi(request("/api/agents/tasks", { method: "POST", body: validTask }), env);
  assert.equal(response.status, 409);
  assert.equal(env.RIRI6_DB.calls.some(call => call.batch), false);
});

test("enqueues an enabled agent with task, workflow and audit in one batch", async () => {
  const env = envFor({ agentEnabled: 1 });
  const response = await handleAgentTaskApi(request("/api/agents/tasks", { method: "POST", body: validTask }), env);
  const body = await response.json();
  assert.equal(response.status, 202);
  assert.equal(body.ok, true);
  assert.equal(body.state, "queued");
  assert.equal(body.deduplicated, false);
  assert.equal(env.RIRI6_DB.calls.find(call => call.batch)?.batch, 3);
});

test("project task is denied when owner mapping is absent", async () => {
  const env = envFor({ projectAllowed: false });
  const response = await handleAgentTaskApi(request("/api/agents/tasks", {
    method: "POST", body: { ...validTask, projectId: "project-1" }
  }), env);
  assert.equal(response.status, 404);
  assert.equal(env.RIRI6_DB.calls.some(call => call.batch), false);
});

test("task status is returned only when owner audit ownership matches", async () => {
  const env = envFor({ taskVisible: true });
  const response = await handleAgentTaskApi(request("/api/agents/tasks/123e4567-e89b-12d3-a456-426614174000"), env);
  assert.equal(response.status, 200);
  assert.equal((await response.json()).task.agentId, "qa");
});

test("unknown task status is not disclosed", async () => {
  const env = envFor({ taskVisible: false });
  const response = await handleAgentTaskApi(request("/api/agents/tasks/123e4567-e89b-12d3-a456-426614174000"), env);
  assert.equal(response.status, 404);
});

test("returns task result audit only to the authenticated owner", async () => {
  const env = envFor();
  const response = await handleAgentTaskApi(request("/api/agents/tasks/123e4567-e89b-12d3-a456-426614174000/audit"), env);
  const body = await response.json();
  assert.equal(response.status, 200);
  assert.equal(body.ok, true);
  assert.equal(body.audit.agentId, "qa");
  assert.equal(body.audit.resultStatus, "completed");
  assert.equal(Object.hasOwn(body.audit, "detail_json"), false);
});

test("requires an authenticated owner for task audit retrieval", async () => {
  const env = envFor({ authenticated: false });
  const response = await handleAgentTaskApi(request("/api/agents/tasks/123e4567-e89b-12d3-a456-426614174000/audit"), env);
  assert.equal(response.status, 401);
  assert.equal(env.RIRI6_DB.calls.some(call => call.sql?.includes("FROM audit_logs")), false);
});

test("fails closed when task audit storage is unavailable", async () => {
  const env = envFor({ fail: true });
  const response = await handleAgentTaskApi(request("/api/agents/tasks/123e4567-e89b-12d3-a456-426614174000/audit"), env);
  assert.equal(response.status, 503);
});

test("does not disclose missing task audit records", async () => {
  const env = envFor({ auditVisible: false });
  const response = await handleAgentTaskApi(request("/api/agents/tasks/123e4567-e89b-12d3-a456-426614174000/audit"), env);
  assert.equal(response.status, 404);
});

test("malformed task id is rejected", async () => {
  const env = envFor();
  const response = await handleAgentTaskApi(request("/api/agents/tasks/not-a-uuid"), env);
  assert.equal(response.status, 400);
});

test("database errors fail closed", async () => {
  const env = envFor({ fail: true });
  const response = await handleAgentTaskApi(request("/api/agents/tasks", { method: "POST", body: validTask }), env);
  assert.equal(response.status, 503);
});
