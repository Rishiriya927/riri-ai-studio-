import test from "node:test";
import assert from "node:assert/strict";
import { handleAgentExecutionApi } from "../src/agents/task-execution-api.js";
import { createSessionCsrfToken } from "../src/auth/csrf-token.js";

const ORIGIN = "https://rishiriya927.github.io";
const COOKIE = "__Host-riri6_session=" + "A".repeat(43);
const CSRF_KEY = "test-only-hmac-key-long-enough-for-tests";
const CSRF_TOKEN = await createSessionCsrfToken({ OWNER_RATE_LIMIT_KEY: CSRF_KEY }, COOKIE);

function envFor({ enabled = false, authenticated = true, projectAllowed = true } = {}) {
  const calls = [];
  return {
    OWNER_ID: "owner-1",
    OWNER_RATE_LIMIT_KEY: CSRF_KEY,
    RIRI6_APP_ORIGIN: ORIGIN,
    AGENT_READONLY_EXECUTION_ENABLED: enabled ? "true" : "false",
    RIRI6_DB: {
      calls,
      prepare(sql) {
        let params = [];
        calls.push(sql);
        return {
          bind(...values) { params = values; return this; },
          async first() {
            if (sql.includes("FROM owner_sessions")) {
              return authenticated ? {
                owner_id: "owner-1",
                expires_at: "2099-01-01T00:00:00.000Z",
                mfa_verified: 1
              } : null;
            }
            if (sql.includes("FROM project_owners")) return projectAllowed ? { allowed: 1 } : null;
            if (sql.includes("UPDATE agent_tasks")) return null;
            return null;
          },
          async run() { return { meta: { changes: 1 } }; }
        };
      }
    }
  };
}

function request(body, { origin = ORIGIN, cookie = COOKIE } = {}) {
  const headers = new Headers({ "Content-Type": "application/json" });
  if (origin) headers.set("Origin", origin);
  if (cookie) { headers.set("Cookie", cookie); headers.set("X-CSRF-Token", CSRF_TOKEN); }
  return new Request("https://preview.example/api/agents/execute", {
    method: "POST", headers, body: JSON.stringify(body)
  });
}

test("execution endpoint is disabled by default", async () => {
  const env = envFor();
  const response = await handleAgentExecutionApi(request({ projectId: "riri-6" }), env);
  assert.equal(response.status, 503);
  assert.equal((await response.json()).error, "agent_execution_disabled");
  assert.equal(env.RIRI6_DB.calls.length, 0);
});

test("requires verified owner session before project access", async () => {
  const env = envFor({ enabled: true, authenticated: false });
  const response = await handleAgentExecutionApi(request({ projectId: "riri-6" }), env);
  assert.equal(response.status, 401);
  assert.equal(env.RIRI6_DB.calls.some(sql => sql.includes("FROM project_owners")), false);
});

test("rejects untrusted origin before owner or queue access", async () => {
  const env = envFor({ enabled: true });
  const response = await handleAgentExecutionApi(request({ projectId: "riri-6" }, { origin: "https://attacker.example" }), env);
  assert.equal(response.status, 403);
  assert.equal(env.RIRI6_DB.calls.length, 0);
});

test("rejects another project and malformed batch before queue claim", async () => {
  const env = envFor({ enabled: true });
  const wrongProject = await handleAgentExecutionApi(request({ projectId: "banking-app" }), env);
  const invalidBatch = await handleAgentExecutionApi(request({ projectId: "riri-6", batchSize: 6 }), env);
  assert.equal(wrongProject.status, 400);
  assert.equal(invalidBatch.status, 400);
  assert.equal(env.RIRI6_DB.calls.some(sql => sql.includes("UPDATE agent_tasks")), false);
});

test("requires explicit owner project mapping", async () => {
  const env = envFor({ enabled: true, projectAllowed: false });
  const response = await handleAgentExecutionApi(request({ projectId: "riri-6" }), env);
  assert.equal(response.status, 404);
  assert.equal(env.RIRI6_DB.calls.some(sql => sql.includes("UPDATE agent_tasks")), false);
});

test("authorized staging invocation safely returns empty queue without provider calls", async () => {
  const env = envFor({ enabled: true, authenticated: true, projectAllowed: true });
  const response = await handleAgentExecutionApi(request({ projectId: "riri-6", batchSize: 2 }), env);
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.ok, true);
  assert.equal(body.processedCount, 0);
  assert.equal(env.RIRI6_DB.calls.some(sql => sql.includes("UPDATE agent_tasks")), true);
});
