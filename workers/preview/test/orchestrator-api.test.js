import test from "node:test";
import assert from "node:assert/strict";
import { handleOrchestratorApi } from "../src/agents/orchestrator-api.js";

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
    headers: { Origin: origin, Cookie: cookie, "Content-Type": "application/json" },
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
  return { RIRI6_DB: db, OWNER_ID: "owner-1", RIRI6_APP_ORIGIN: "https://app.example.test" };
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
