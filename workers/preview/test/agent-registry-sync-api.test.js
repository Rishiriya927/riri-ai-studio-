import test from "node:test";
import assert from "node:assert/strict";
import { createOwnerSession } from "../src/auth/owner-session.js";
import { createSessionCsrfToken } from "../src/auth/csrf-token.js";
import { handleAgentRegistrySyncApi } from "../src/agents/registry-sync-api.js";
import { AGENTS } from "../src/agents/registry.js";

const csrfByCookie = new Map();
const CSRF_KEY = "test-only-hmac-key-long-enough-for-tests";

function makeDb({ schemaComplete = true } = {}) {
  const columns = [
    "id", "name", "description", "capabilities_json", "input_schema_json",
    "output_schema_json", "permission_scope", "enabled", "created_at", "updated_at"
  ];
  const prepared = [];
  const sessions = [];
  let batchCalls = 0;
  let batchStatements = [];
  return {
    prepared,
    sessions,
    get batchCalls() { return batchCalls; },
    get batchStatements() { return batchStatements; },
    prepare(sql) {
      const statement = {
        sql,
        values: [],
        bind(...values) { statement.values = values; return statement; },
        async run() {
          if (sql.includes("INSERT INTO owner_sessions")) {
            sessions.push({
              id: statement.values[0],
              owner_id: statement.values[1],
              token_digest: statement.values[2],
              created_at: statement.values[3],
              expires_at: statement.values[4],
              revoked_at: null,
              mfa_verified: 1
            });
            return { meta: { changes: 1 } };
          }
          return { meta: { changes: 0 } };
        },
        async first() {
          if (sql.includes("FROM owner_sessions")) {
            return sessions.find(row => row.token_digest === statement.values[0] &&
              row.revoked_at === null && row.expires_at > statement.values[1] && row.mfa_verified === 1) ?? null;
          }
          return null;
        },
        async all() {
          if (sql === "PRAGMA table_info(agent_registry)") {
            return { results: (schemaComplete ? columns : columns.filter(name => name !== "enabled")).map(name => ({ name })) };
          }
          return { results: [] };
        }
      };
      prepared.push(statement);
      return statement;
    },
    async batch(statements) {
      batchCalls += 1;
      batchStatements = statements;
      return statements.map(() => ({ success: true }));
    }
  };
}

async function setup({ enabled = true, schemaComplete = true } = {}) {
  const db = makeDb({ schemaComplete });
  const env = {
    RIRI6_DB: db,
    OWNER_ID: "owner-1",
    OWNER_RATE_LIMIT_KEY: CSRF_KEY,
    RIRI6_APP_ORIGIN: "https://riri.example",
    AGENT_REGISTRY_SYNC_ENABLED: enabled ? "true" : "false"
  };
  const session = await createOwnerSession(env, env.OWNER_ID, { mfaVerified: true });
  const cookie = session.cookie.split(";")[0];
  csrfByCookie.set(cookie, await createSessionCsrfToken(env, cookie));
  return { env, db, cookie };
}

function request({ cookie, body = { activateReadOnlyRuntimeAgents: false }, origin = "https://riri.example", method = "POST" } = {}) {
  const headers = new Headers();
  if (origin) headers.set("Origin", origin);
  if (cookie) { headers.set("Cookie", cookie); if (method === "POST" && csrfByCookie.has(cookie)) headers.set("X-CSRF-Token", csrfByCookie.get(cookie)); }
  if (body !== undefined && method !== "GET" && method !== "HEAD") headers.set("Content-Type", "application/json");
  return new Request("https://preview.example/api/agents/registry/sync", {
    method, headers, body: method === "GET" || method === "HEAD" || body === undefined ? undefined : JSON.stringify(body)
  });
}

test("registry sync is disabled unless explicitly enabled in environment", async () => {
  const { env, db, cookie } = await setup({ enabled: false });
  const response = await handleAgentRegistrySyncApi(request({ cookie }), env);
  assert.equal(response.status, 503);
  assert.equal((await response.json()).error, "agent_registry_sync_disabled");
  assert.equal(db.batchCalls, 0);
});

test("requires a verified owner session", async () => {
  const { env, db } = await setup();
  const response = await handleAgentRegistrySyncApi(request(), env);
  assert.equal(response.status, 401);
  assert.equal(db.batchCalls, 0);
});

test("rejects untrusted origins before any registry write", async () => {
  const { env, db, cookie } = await setup();
  const response = await handleAgentRegistrySyncApi(request({ cookie, origin: "https://evil.example" }), env);
  assert.equal(response.status, 403);
  assert.equal(db.batchCalls, 0);
});

test("rejects malformed or implicit activation requests", async () => {
  const { env, db, cookie } = await setup();
  const response = await handleAgentRegistrySyncApi(request({ cookie, body: {} }), env);
  assert.equal(response.status, 400);
  assert.equal(db.batchCalls, 0);
});

test("fails closed when the registry schema is incomplete", async () => {
  const { env, db, cookie } = await setup({ schemaComplete: false });
  const response = await handleAgentRegistrySyncApi(request({ cookie }), env);
  assert.equal(response.status, 503);
  assert.equal(db.batchCalls, 0);
});

test("owner can explicitly sync specs without enabling agents and the action is audited", async () => {
  const { env, db, cookie } = await setup();
  const response = await handleAgentRegistrySyncApi(request({ cookie }), env);
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.synced, AGENTS.length);
  assert.equal(body.activationRequested, false);
  assert.deepEqual(body.enabledAgentIds, []);
  assert.equal(db.batchCalls, 1);
  assert.equal(db.batchStatements.length, AGENTS.length + 3);
  assert.match(db.batchStatements[0].sql, /INSERT INTO projects/);
  assert.match(db.batchStatements[1].sql, /INSERT INTO project_owners/);
  assert.equal(db.batchStatements[1].values[1], "owner-1");
  assert.match(db.batchStatements.at(-1).sql, /INSERT INTO audit_logs/);
  assert.equal(db.batchStatements.at(-1).values[1], "owner-1");
});

test("activation request is explicit and limited to read-only runtime agents", async () => {
  const { env, db, cookie } = await setup();
  const response = await handleAgentRegistrySyncApi(request({
    cookie,
    body: { activateReadOnlyRuntimeAgents: true }
  }), env);
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.deepEqual(body.enabledAgentIds, ["orchestrator", "github-ops", "cloudflare-ops"]);
  const enabled = db.batchStatements.slice(2, 2 + AGENTS.length)
    .filter(statement => statement.values[7] === 1)
    .map(statement => statement.values[0]);
  assert.deepEqual(enabled, body.enabledAgentIds);
});

test("rejects unsupported methods without touching D1", async () => {
  const { env, db, cookie } = await setup();
  const response = await handleAgentRegistrySyncApi(request({ cookie, method: "GET" }), env);
  assert.equal(response.status, 405);
  assert.equal(db.batchCalls, 0);
});
