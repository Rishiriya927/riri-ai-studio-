import test from "node:test";
import assert from "node:assert/strict";
import { authorizeOwnerRequest, permissionForRoute } from "../src/auth/permissions.js";
import { createSessionCsrfToken } from "../src/auth/csrf-token.js";

const token = "A".repeat(43);
const APP_ORIGIN = "https://riri6-staging.pages.dev";
const CSRF_KEY = "test-only-hmac-key-long-enough-for-tests";
const COOKIE_HEADER = "__Host-riri6_session=" + token;
const CSRF_TOKEN = await createSessionCsrfToken({ OWNER_RATE_LIMIT_KEY: CSRF_KEY }, COOKIE_HEADER);
const request = (path, method = "POST", cookie = token, browser = { origin: APP_ORIGIN }) => {
  const headers = {};
  if (cookie) headers.Cookie = "__Host-riri6_session=" + cookie;
  if (browser.origin) headers.Origin = browser.origin;
  if (browser.referer) headers.Referer = browser.referer;
  if (method === "POST" && browser.csrf !== false) headers["X-CSRF-Token"] = typeof browser.csrf === "string" ? browser.csrf : CSRF_TOKEN;
  return new Request("https://preview.example" + path, { method, headers });
};

function env({ session = { owner_id: "owner-1", mfa_verified: 1 }, ownerId = "owner-1", fail = false, origin = APP_ORIGIN } = {}) {
  return {
    OWNER_ID: ownerId,
    OWNER_RATE_LIMIT_KEY: CSRF_KEY,
    RIRI6_APP_ORIGIN: origin,
    RIRI6_DB: {
      prepare(sql) {
        return {
          bind() { return this; },
          async first() {
            if (fail) throw new Error("db failure");
            return sql.includes("owner_sessions") ? session : null;
          }
        };
      }
    }
  };
}

test("route permission registry explicitly maps protected capabilities", () => {
  assert.equal(permissionForRoute("POST", "/api/agents/tasks"), "agent_tasks:create");
  assert.equal(permissionForRoute("GET", "/api/agents/tasks/123"), "agent_tasks:read");
  assert.equal(permissionForRoute("GET", "/api/agents/tasks/123/audit"), "agent_tasks:audit:read");
  assert.equal(permissionForRoute("POST", "/api/orchestrator/plans"), "orchestrator:plans:create");
  assert.equal(permissionForRoute("POST", "/api/approvals/patch"), "approvals:request_patch");
  assert.equal(permissionForRoute("GET", "/api/approvals/patch"), null);
  assert.equal(permissionForRoute("POST", "/api/approvals/11111111-1111-4111-8111-111111111111/execute-patch"), "approvals:execute_patch");
  assert.equal(permissionForRoute("GET", "/api/approvals/11111111-1111-4111-8111-111111111111/execute-patch"), null);
  assert.equal(permissionForRoute("POST", "/api/agents/registry/sync"), "agent_registry:sync");
  assert.equal(permissionForRoute("DELETE", "/api/agents/tasks/123"), null);
  assert.equal(permissionForRoute("GET", "/api/admin/secrets"), null);
});

test("verified owner receives only the registered route permission", async () => {
  const result = await authorizeOwnerRequest(request("/api/agents/tasks"), env());
  assert.equal(result.allowed, true);
  assert.equal(result.principal.type, "owner");
  assert.equal(result.principal.id, "owner-1");
  assert.equal(result.permission, "agent_tasks:create");
});

test("protected POST routes reject missing and mismatched CSRF tokens", async () => {
  const missing = await authorizeOwnerRequest(request("/api/agents/tasks", "POST", token, {
    origin: APP_ORIGIN, csrf: false
  }), env());
  assert.deepEqual(missing, { allowed: false, status: 403, reason: "csrf_validation_failed" });
  const mismatch = await authorizeOwnerRequest(request("/api/agents/tasks", "POST", token, {
    origin: APP_ORIGIN, csrf: "wrong-token"
  }), env());
  assert.deepEqual(mismatch, { allowed: false, status: 403, reason: "csrf_validation_failed" });
});

test("missing session, owner mismatch and MFA-unverified session are denied", async () => {
  assert.deepEqual(
    await authorizeOwnerRequest(request("/api/agents/tasks", "POST", ""), env()),
    { allowed: false, status: 401, reason: "authentication_required" }
  );
  assert.equal((await authorizeOwnerRequest(request("/api/agents/tasks"), env({ ownerId: "another-owner" }))).allowed, false);
  assert.equal((await authorizeOwnerRequest(request("/api/agents/tasks"), env({
    session: { owner_id: "owner-1", mfa_verified: 0 }
  }))).status, 401);
});

test("unknown route and method are deny-by-default", async () => {
  assert.equal((await authorizeOwnerRequest(request("/api/admin/keys"), env())).status, 403);
  assert.equal((await authorizeOwnerRequest(request("/api/agents/tasks", "DELETE"), env())).status, 403);
});

test("permission policy can explicitly restrict a principal capability", async () => {
  const result = await authorizeOwnerRequest(request("/api/agents/tasks"), env(), { permissions: ["agent_tasks:read"] });
  assert.deepEqual(result, { allowed: false, status: 403, reason: "permission_denied" });
});

test("authorization storage failure fails closed", async () => {
  const result = await authorizeOwnerRequest(request("/api/agents/tasks"), env({ fail: true }));
  assert.deepEqual(result, { allowed: false, status: 503, reason: "authentication_unavailable" });
});

test("owner-authorized GET routes reject missing Origin and Referer", async () => {
  const result = await authorizeOwnerRequest(request("/api/agents/tasks/123", "GET", token, {}), env());
  assert.deepEqual(result, { allowed: false, status: 403, reason: "origin_not_allowed" });
});

test("owner-authorized GET routes reject an untrusted Origin before session lookup", async () => {
  const result = await authorizeOwnerRequest(request("/api/agents/tasks/123/audit", "GET", token, {
    origin: "https://attacker.example"
  }), env());
  assert.deepEqual(result, { allowed: false, status: 403, reason: "origin_not_allowed" });
});

test("owner-authorized GET routes accept a same-origin Referer when Origin is absent", async () => {
  const result = await authorizeOwnerRequest(request("/api/agents/tasks/123", "GET", token, {
    referer: APP_ORIGIN + "/dashboard"
  }), env());
  assert.equal(result.allowed, true);
  assert.equal(result.permission, "agent_tasks:read");
});

test("owner-authorized requests reject a non-HTTPS configured application origin", async () => {
  const result = await authorizeOwnerRequest(request("/api/agents/tasks"), env({
    origin: "http://riri6-staging.pages.dev"
  }));
  assert.deepEqual(result, { allowed: false, status: 403, reason: "origin_not_allowed" });
});
