import test from "node:test";
import assert from "node:assert/strict";
import { handleApprovedPatchExecutionApi } from "../src/agents/approved-patch-api.js";
import { createSessionCsrfToken } from "../src/auth/csrf-token.js";

const ORIGIN = "https://rishiriya927.github.io";
const COOKIE = "__Host-riri6_session=" + "A".repeat(43);
const CSRF_KEY = "test-only-hmac-key-long-enough-for-tests";
const CSRF_TOKEN = await createSessionCsrfToken({ OWNER_RATE_LIMIT_KEY: CSRF_KEY }, COOKIE);
const APPROVAL_ID = "11111111-1111-4111-8111-111111111111";

function request({ origin = ORIGIN, body = { requestFingerprint: "a".repeat(64) }, cookie = COOKIE } = {}) {
  const headers = new Headers({ "Content-Type": "application/json" });
  if (origin) headers.set("Origin", origin);
  if (cookie) { headers.set("Cookie", cookie); headers.set("X-CSRF-Token", CSRF_TOKEN); }
  return new Request("https://preview.example/api/approvals/" + APPROVAL_ID + "/execute-patch", {
    method: "POST", headers, body: JSON.stringify(body)
  });
}

function env({ authenticated = true, provider = null } = {}) {
  const calls = [];
  return {
    OWNER_ID: "owner-1",
    OWNER_RATE_LIMIT_KEY: CSRF_KEY,
    RIRI6_APP_ORIGIN: ORIGIN,
    GITHUB_PATCH_PROVIDER: provider,
    RIRI6_DB: {
      calls,
      prepare(sql) {
        calls.push(sql);
        return {
          bind() { return this; },
          async first() {
            if (sql.includes("FROM owner_sessions")) return authenticated
              ? { owner_id: "owner-1", expires_at: "2099-01-01T00:00:00.000Z", mfa_verified: 1 }
              : null;
            return null;
          }
        };
      }
    }
  };
}

test("approved patch execution requires a verified owner session", async () => {
  const state = env({ authenticated: false, provider: { fetch: async () => { throw new Error("must_not_call"); } } });
  const response = await handleApprovedPatchExecutionApi(request(), state, APPROVAL_ID);
  assert.equal(response.status, 401);
  assert.equal(state.RIRI6_DB.calls.some(sql => sql.includes("FROM approvals")), false);
});

test("approved patch execution rejects an untrusted origin before database access", async () => {
  const state = env({ provider: { fetch: async () => { throw new Error("must_not_call"); } } });
  const response = await handleApprovedPatchExecutionApi(request({ origin: "https://attacker.example" }), state, APPROVAL_ID);
  assert.equal(response.status, 403);
  assert.equal(state.RIRI6_DB.calls.some(sql => sql.includes("FROM approvals")), false);
});

test("approved patch execution fails closed when the dedicated GitHub patch provider is absent", async () => {
  const state = env();
  const response = await handleApprovedPatchExecutionApi(request(), state, APPROVAL_ID);
  assert.equal(response.status, 503);
  assert.equal((await response.json()).error, "patch_provider_not_configured");
  assert.equal(state.RIRI6_DB.calls.some(sql => sql.includes("FROM approvals")), false);
});

test("approved patch execution rejects malformed fingerprints before provider or approval access", async () => {
  const state = env({ provider: { fetch: async () => { throw new Error("must_not_call"); } } });
  const response = await handleApprovedPatchExecutionApi(request({ body: { requestFingerprint: "bad" } }), state, APPROVAL_ID);
  assert.equal(response.status, 400);
  assert.equal(state.RIRI6_DB.calls.some(sql => sql.includes("FROM approvals")), false);
});
