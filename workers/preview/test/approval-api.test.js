import test from "node:test";
import assert from "node:assert/strict";
import { createOwnerSession } from "../src/auth/owner-session.js";
import { createSessionCsrfToken } from "../src/auth/csrf-token.js";
import { handleApprovalApi } from "../src/agents/approval-api.js";

const ORIGIN = "https://riri6-staging.pages.dev";
const OWNER_ID = "owner-verified-1";
const CSRF_KEY = "test-only-hmac-key-long-enough-for-approval-api";
const approvals = new Map();
const csrfTokens = new Map();

function makeDb() {
  const sessions = [];
  const events = [];
  const db = {
    sessions, events,
    prepare(sql) {
      let values = [];
      const statement = {
        sql,
        bind(...args) { values = args; statement.values = args; return statement; },
        async run() {
          if (sql.includes("INSERT INTO owner_sessions")) {
            sessions.push({
              id: values[0], owner_id: values[1], token_digest: values[2],
              created_at: values[3], expires_at: values[4], revoked_at: null, mfa_verified: 1
            });
            return { meta: { changes: 1 } };
          }
          return { meta: { changes: 0 } };
        },
        async all() {
          if (sql.includes("FROM approvals")) return { results: [{ id: "approval-1", task_id: "task-1", action_kind: "draft_patch", reason: "Review patch", status: "pending", requested_at: "2026-12-27T00:00:00.000Z", action_type: "draft_patch", title: "Draft a code patch", details: JSON.stringify({ files: ["src/index.js"] }), target_id: "task-1", request_fingerprint: "a".repeat(64), expires_at: "2026-12-28T00:00:00.000Z", budget_limit_minor: null, budget_currency: null }] };
          return { results: [] };
        },
        async first() {
          if (sql.includes("FROM owner_sessions")) {
            return sessions.find(row => row.token_digest === values[0] &&
              row.revoked_at === null && row.expires_at > values[1]) ?? null;
          }
          return null;
        }
      };
      return statement;
    },
    async batch(statements) {
      const results = [];
      for (const statement of statements) {
        if (statement.sql.startsWith("UPDATE approvals SET status=")) {
          const [decision, decidedAt, actorId, approvalId] = statement.values;
          const approval = approvals.get(approvalId);
          const allowed = approval && approval.status === "pending" &&
            approval.consumedAt == null && approval.expiresAt > decidedAt;
          if (allowed) {
            approval.status = decision;
            approval.decidedAt = decidedAt;
            approval.decidedBy = actorId;
          }
          results.push({ success: true, meta: { changes: allowed ? 1 : 0 } });
        } else if (statement.sql.startsWith("UPDATE agent_tasks SET status=") || statement.sql.startsWith("UPDATE workflow_runs SET status=")) {
          results.push({ success: true, meta: { changes: 0 } });
        } else if (statement.sql.startsWith("INSERT INTO audit_logs")) {
          results.push({ success: true, meta: { changes: 1 } });
        } else if (statement.sql.startsWith("INSERT INTO approval_events")) {
          const [id, approvalId, eventType, actorId, detailJson, createdAt] = statement.values;
          const approval = approvals.get(approvalId);
          const allowed = approval && approval.status === eventType &&
            approval.decidedBy === actorId && approval.decidedAt === createdAt;
          if (allowed) events.push({ id, approvalId, eventType, actorId, detailJson, createdAt });
          results.push({ success: true, meta: { changes: allowed ? 1 : 0 } });
        } else {
          results.push({ success: true, meta: { changes: 0 } });
        }
      }
      return results;
    }
  };
  return db;
}

async function setup() {
  const db = makeDb();
  const env = {
    RIRI6_DB: db,
    OWNER_ID,
    OWNER_RATE_LIMIT_KEY: CSRF_KEY,
    RIRI6_APP_ORIGIN: ORIGIN
  };
  const session = await createOwnerSession(env, OWNER_ID, { mfaVerified: true });
  const cookie = session.cookie.split(";")[0];
  const csrf = await createSessionCsrfToken(env, cookie);
  csrfTokens.set(cookie, csrf);
  return { env, db, cookie, csrf };
}

function request(approvalId, { cookie, csrf, body, origin = ORIGIN } = {}) {
  const headers = new Headers({ Origin: origin, "Content-Type": "application/json" });
  if (cookie) headers.set("Cookie", cookie);
  if (csrf) headers.set("X-CSRF-Token", csrf);
  return new Request("https://preview.example/api/approvals/" + approvalId + "/decision", {
    method: "POST", headers, body: JSON.stringify(body ?? { decision: "approved" })
  });
}

test("requires a verified owner session and denies anonymous decisions", async () => {
  const { env } = await setup();
  const response = await handleApprovalApi(request(crypto.randomUUID()), env);
  assert.equal(response.status, 401);
});

test("requires session-bound CSRF and rejects missing or invalid tokens", async () => {
  const { env, cookie } = await setup();
  const missing = await handleApprovalApi(request(crypto.randomUUID(), { cookie }), env);
  assert.equal(missing.status, 403);
  const invalid = await handleApprovalApi(request(crypto.randomUUID(), { cookie, csrf: "invalid" }), env);
  assert.equal(invalid.status, 403);
});

test("records decision using server-verified owner identity, not caller-supplied actor", async () => {
  const { env, db, cookie, csrf } = await setup();
  const id = crypto.randomUUID();
  approvals.set(id, { status: "pending", expiresAt: new Date(Date.now() + 60_000).toISOString() });
  const response = await handleApprovalApi(request(id, {
    cookie, csrf, body: { decision: "approved" }
  }), env);
  assert.equal(response.status, 200);
  assert.equal((await response.json()).decision, "approved");
  assert.equal(approvals.get(id).decidedBy, OWNER_ID);
  assert.equal(db.events.length, 1);
  assert.equal(db.events[0].actorId, OWNER_ID);
});

test("rejects caller-supplied actor or extra authority fields", async () => {
  const { env, cookie, csrf } = await setup();
  const id = crypto.randomUUID();
  approvals.set(id, { status: "pending", expiresAt: new Date(Date.now() + 60_000).toISOString() });
  const response = await handleApprovalApi(request(id, {
    cookie, csrf, body: { decision: "approved", actorId: "attacker" }
  }), env);
  assert.equal(response.status, 400);
  assert.equal(approvals.get(id).status, "pending");
});

test("decision is single-use and expired approvals cannot be decided", async () => {
  const { env, cookie, csrf } = await setup();
  const id = crypto.randomUUID();
  approvals.set(id, { status: "pending", expiresAt: new Date(Date.now() + 60_000).toISOString() });
  const first = await handleApprovalApi(request(id, { cookie, csrf }), env);
  assert.equal(first.status, 200);
  const replay = await handleApprovalApi(request(id, { cookie, csrf }), env);
  assert.equal(replay.status, 409);

  const expiredId = crypto.randomUUID();
  approvals.set(expiredId, { status: "pending", expiresAt: new Date(Date.now() - 60_000).toISOString() });
  const expired = await handleApprovalApi(request(expiredId, { cookie, csrf }), env);
  assert.equal(expired.status, 409);
});

test("rejects malformed approval identifiers and non-decision methods", async () => {
  const { env, cookie, csrf } = await setup();
  const malformed = await handleApprovalApi(request("not-an-id", { cookie, csrf }), env);
  assert.equal(malformed.status, 405);
  const get = new Request("https://preview.example/api/approvals/" + crypto.randomUUID() + "/decision", {
    method: "GET", headers: { Origin: ORIGIN, Cookie: cookie }
  });
  assert.equal((await handleApprovalApi(get, env)).status, 405);
});

test("lists pending approvals only for a verified owner session", async () => {
  const { env, cookie } = await setup();
  const response = await handleApprovalApi(new Request("https://preview.example/api/approvals?status=pending&limit=10", {
    method: "GET", headers: { Origin: ORIGIN, Cookie: cookie }
  }), env);
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.approvals.length, 1);
  assert.equal(body.approvals[0].id, "approval-1");
  assert.deepEqual(body.approvals[0].action, { files: ["src/index.js"] });
});

test("approval inbox denies anonymous requests", async () => {
  const { env } = await setup();
  const response = await handleApprovalApi(new Request("https://preview.example/api/approvals", {
    method: "GET", headers: { Origin: ORIGIN }
  }), env);
  assert.equal(response.status, 401);
});

test("approval inbox rejects unbounded or invalid filters", async () => {
  const { env, cookie } = await setup();
  const response = await handleApprovalApi(new Request("https://preview.example/api/approvals?status=all&limit=999999", {
    method: "GET", headers: { Origin: ORIGIN, Cookie: cookie }
  }), env);
  assert.equal(response.status, 400);
});
