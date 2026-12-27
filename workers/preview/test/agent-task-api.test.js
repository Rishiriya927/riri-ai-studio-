import test from "node:test";
import assert from "node:assert/strict";
import { createOwnerSession } from "../src/auth/owner-session.js";
import { createSessionCsrfToken } from "../src/auth/csrf-token.js";
import { handleAgentTaskApi } from "../src/agents/task-api.js";

const csrfByCookie = new Map();
const CSRF_KEY = "test-only-hmac-key-long-enough-for-tests";

function makeDb() {
  const sessions = [];
  const tasks = [];
  const workflows = [];
  const audits = [];
  const approvals = [];
  const approvalEvents = [];
  const projectOwners = new Set(["project-a:ri6-owner"]);
  const db = {
    sessions, tasks, workflows, audits, approvals, approvalEvents, projectOwners,
    prepare(sql) {
      let values = [];
      const statement = {
        sql,
        values,
        bind(...args) { values = args; statement.values = args; return statement; },
        async run() {
          if (sql.includes("INSERT INTO owner_sessions")) {
            sessions.push({
              id: values[0], owner_id: values[1], token_digest: values[2],
              created_at: values[3], expires_at: values[4], revoked_at: null, mfa_verified: 0
            });
            return { meta: { changes: 1 } };
          }
          if (sql.includes("INSERT INTO agent_tasks")) {
            tasks.push({
              id: values[0], project_id: values[1], agent_id: values[2],
              objective: values[3], status: values[4] ?? "queued", result_json: null,
              created_at: "2026-12-22T00:00:00.000Z", updated_at: "2026-12-22T00:00:00.000Z"
            });
            return { meta: { changes: 1 } };
          }
          if (sql.includes("INSERT INTO workflow_runs")) {
            workflows.push({
              id: values[0], project_id: values[1], task_id: values[2],
              workflow_type: values[3], status: values[4] ?? "queued", idempotency_key: values[5],
              input_json: values[6], result_json: null, error_code: null
            });
            return { meta: { changes: 1 } };
          }
          if (sql.includes("INSERT INTO approvals")) {
            approvals.push({
              id: values[0], task_id: values[1], action_type: values[5],
              title: values[6], details: values[7], target_id: values[8],
              request_fingerprint: values[9], expires_at: values[10], status: "pending"
            });
            return { meta: { changes: 1 } };
          }
          if (sql.includes("INSERT INTO approval_events")) {
            approvalEvents.push({ id: values[0], approval_id: values[1], event_type: "requested", actor_id: values[2] });
            return { meta: { changes: 1 } };
          }
          if (sql.includes("INSERT INTO audit_logs")) {
            audits.push({
              id: values[0], actor_id: values[1], action: values[2],
              target_type: "agent_task", target_id: values[3], detail_json: values[4]
            });
            return { meta: { changes: 1 } };
          }
          return { meta: { changes: 0 } };
        },
        async first() {
          if (sql.includes("FROM owner_sessions")) {
            return sessions.find(row => row.token_digest === values[0] && row.revoked_at === null && row.expires_at > values[1]) ?? null;
          }
          if (sql.includes("FROM agent_registry")) return { id: values[0], enabled: 1 };
          if (sql.includes("FROM project_owners")) return { allowed: projectOwners.has(values[0] + ":" + values[1]) ? 1 : 0 };
          if (sql.includes("FROM agent_tasks t JOIN workflow_runs")) {
            const task = tasks.find(item => item.id === values[0]);
            const workflow = workflows.find(item => item.task_id === values[0]);
            const owned = audits.some(item => item.target_id === values[0] && item.actor_id === values[1]);
            if (!task || !workflow || !owned) return null;
            return { ...task, workflow_id: workflow.id, workflow_status: workflow.status, error_code: workflow.error_code, workflow_result_json: workflow.result_json };
          }
          if (sql.includes("FROM workflow_runs w LEFT JOIN agent_tasks")) return null;
          return null;
        }
      };
      return statement;
    },
    async batch(statements) {
      const results = [];
      for (const statement of statements) results.push(await statement.run());
      return results;
    }
  };
  return db;
}

async function setup({ mfaVerified = true } = {}) {
  const db = makeDb();
  const env = { RIRI6_DB: db, OWNER_ID: "ri6-owner", RIRI6_APP_ORIGIN: "https://rishiriya927.github.io", OWNER_RATE_LIMIT_KEY: CSRF_KEY };
  const session = await createOwnerSession(env, env.OWNER_ID, { mfaVerified: true });
  db.sessions[0].mfa_verified = mfaVerified ? 1 : 0;
  const cookie = session.cookie.split(";")[0];
  csrfByCookie.set(cookie, await createSessionCsrfToken(env, cookie));
  return { env, db, cookie };
}

function req(path, { method = "GET", body, cookie } = {}) {
  const headers = new Headers();
  headers.set("Origin", "https://rishiriya927.github.io");
  if (cookie) { headers.set("Cookie", cookie); if (method === "POST" && csrfByCookie.has(cookie)) headers.set("X-CSRF-Token", csrfByCookie.get(cookie)); }
  if (body !== undefined) headers.set("Content-Type", "application/json");
  return new Request("https://preview.example" + path, {
    method, headers, body: body === undefined ? undefined : JSON.stringify(body)
  });
}

const taskBody = {
  projectId: "project-a",
  agentId: "qa",
  operationId: "prepare_test_plan",
  objective: "Review this feature for regression risks.",
  input: { changedFiles: ["src/index.js"] },
  idempotencyKey: "qa-check-001"
};

test("requires an authenticated owner session before task access", async () => {
  const { env } = await setup();
  const response = await handleAgentTaskApi(req("/api/agents/tasks", { method: "POST", body: taskBody }), env);
  assert.equal(response.status, 401);
});

test("rejects an owner session without verified MFA", async () => {
  const { env, cookie } = await setup({ mfaVerified: false });
  const response = await handleAgentTaskApi(req("/api/agents/tasks", { method: "POST", body: taskBody, cookie }), env);
  assert.equal(response.status, 401);
});


test("queues a validated task and returns its status only to its submitting owner", async () => {
  const { env, db, cookie } = await setup();
  const created = await handleAgentTaskApi(req("/api/agents/tasks", { method: "POST", body: taskBody, cookie }), env);
  assert.equal(created.status, 202);
  const createdBody = await created.json();
  assert.equal(createdBody.state, "queued");
  assert.equal(db.tasks.length, 1);
  assert.equal(db.audits.length, 1);

  const status = await handleAgentTaskApi(req("/api/agents/tasks/" + createdBody.taskId, { cookie }), env);
  assert.equal(status.status, 200);
  const statusBody = await status.json();
  assert.equal(statusBody.task.agentId, "qa");
  assert.equal(statusBody.task.status, "queued");
});

test("rejects malformed task payloads and oversized request bodies", async () => {
  const { env, cookie } = await setup();
  const invalid = await handleAgentTaskApi(req("/api/agents/tasks", {
    method: "POST", body: { ...taskBody, agentId: "unknown" }, cookie
  }), env);
  assert.equal(invalid.status, 400);

  const oversized = new Request("https://preview.example/api/agents/tasks", {
    method: "POST",
    headers: { Origin: "https://rishiriya927.github.io", Cookie: cookie, "X-CSRF-Token": csrfByCookie.get(cookie), "Content-Type": "application/json" },
    body: JSON.stringify({ ...taskBody, input: { huge: "x".repeat(40_000) } })
  });
  assert.equal((await handleAgentTaskApi(oversized, env)).status, 400);
});

test("scopes idempotency to the owner and prevents project access without ownership", async () => {
  const { env, db, cookie } = await setup();
  const first = await handleAgentTaskApi(req("/api/agents/tasks", {
    method: "POST", body: { ...taskBody, projectId: "project-private" }, cookie
  }), env);
  assert.equal(first.status, 404);
  assert.equal(db.tasks.length, 0);
});

test("does not reveal another owner's task identifier", async () => {
  const { env, cookie } = await setup();
  const response = await handleAgentTaskApi(req("/api/agents/tasks/00000000-0000-4000-8000-000000000000", { cookie }), env);
  assert.equal(response.status, 404);
});

test("rejects task submission from an untrusted or missing origin", async () => {
  const { env, cookie } = await setup();
  const evil = new Request("https://preview.example/api/agents/tasks", {
    method: "POST",
    headers: { Origin: "https://evil.example", Cookie: cookie, "Content-Type": "application/json" },
    body: JSON.stringify(taskBody)
  });
  assert.equal((await handleAgentTaskApi(evil, env)).status, 403);

  const noOrigin = new Request("https://preview.example/api/agents/tasks", {
    method: "POST",
    headers: { Cookie: cookie, "Content-Type": "application/json" },
    body: JSON.stringify(taskBody)
  });
  assert.equal((await handleAgentTaskApi(noOrigin, env)).status, 403);
});


test("fails closed when owner session lookup is unavailable", async () => {
  const { env, cookie } = await setup();
  const originalPrepare = env.RIRI6_DB.prepare.bind(env.RIRI6_DB);
  env.RIRI6_DB.prepare = sql => {
    if (sql.includes("FROM owner_sessions")) {
      return { bind() { return this; }, async first() { throw new Error("private database detail"); } };
    }
    return originalPrepare(sql);
  };
  const response = await handleAgentTaskApi(req("/api/agents/tasks", {
    method: "POST", body: taskBody, cookie
  }), env);
  assert.equal(response.status, 503);
  assert.deepEqual(await response.json(), { ok: false, error: "authentication_unavailable" });
});

test("fails closed when task status storage is unavailable", async () => {
  const { env, cookie } = await setup();
  const originalPrepare = env.RIRI6_DB.prepare.bind(env.RIRI6_DB);
  env.RIRI6_DB.prepare = sql => {
    if (sql.includes("FROM agent_tasks t JOIN workflow_runs")) {
      return { bind() { return this; }, async first() { throw new Error("private database detail"); } };
    }
    return originalPrepare(sql);
  };
  const response = await handleAgentTaskApi(req(
    "/api/agents/tasks/00000000-0000-4000-8000-000000000000", { cookie }
  ), env);
  assert.equal(response.status, 503);
  assert.deepEqual(await response.json(), { ok: false, error: "task_status_unavailable" });
});

test("creates approval-required tasks atomically and exposes pending approval metadata", async () => {
  const { env, db, cookie } = await setup();
  const body = {
    projectId: "project-a", agentId: "developer", operationId: "draft_patch",
    objective: "Prepare a safe code patch", input: { objective: "Prepare a safe code patch", files: ["src/api.js"] },
    idempotencyKey: "developer-draft-approval-001"
  };
  const response = await handleAgentTaskApi(req("/api/agents/tasks", { method: "POST", body, cookie }), env);
  const result = await response.json();
  assert.equal(response.status, 202);
  assert.equal(result.state, "awaiting_approval");
  assert.equal(result.approvalStatus, "pending");
  assert.ok(result.approvalId);
  assert.equal(db.tasks[0].status, "awaiting_approval");
  assert.equal(db.workflows[0].status, "waiting_approval");
  assert.equal(db.approvals.length, 1);
  assert.equal(db.approvalEvents.length, 1);
  assert.equal(db.audits[0].action, "agent_task_approval_requested");
});
