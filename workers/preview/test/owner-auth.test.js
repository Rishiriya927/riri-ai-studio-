import test from "node:test";
import assert from "node:assert/strict";
import { createPasswordHash } from "../src/auth/password.js";
import { handleOwnerAuth } from "../src/auth/owner-auth.js";
import { createOwnerSession } from "../src/auth/owner-session.js";

const ORIGIN = "https://rishiriya927.github.io";
const PASSWORD = "Correct-Horse-Battery-42!";

function fakeDb() {
  const rows = [];
  const credentials = new Map();
  return {
    rows,
    credentials,
    prepare(sql) {
      let values = [];
      return {
        bind(...args) { values = args; return this; },
        async run() {
          if (sql.startsWith("INSERT INTO owner_sessions")) {
            rows.push({
              id: values[0], owner_id: values[1], token_digest: values[2],
              created_at: values[3], expires_at: values[4], revoked_at: null, mfa_verified: 1
            });
            return { meta: { changes: 1 } };
          }
          if (sql.startsWith("UPDATE owner_sessions")) {
            const row = rows.find(item => item.token_digest === values[1] && item.revoked_at === null);
            if (row) row.revoked_at = values[0];
            return { meta: { changes: row ? 1 : 0 } };
          }
          return { meta: { changes: 0 } };
        },
        async first() {
          if (sql.includes("FROM owner_sessions")) {
            return rows.find(row => row.token_digest === values[0] && row.revoked_at === null && row.expires_at > values[1]) ?? null;
          }
          if (sql.includes("FROM owner_credentials")) {
            return credentials.get(values[0]) ?? null;
          }
          return null;
        }
      };
    }
  };
}

function fakeLimiter({ blocked = false } = {}) {
  const actions = [];
  const keys = [];
  const namespace = {
    idFromName(name) { keys.push(name); return { name }; },
    get() {
      return {
        async fetch(_url, init) {
          const body = JSON.parse(init.body);
          actions.push(body);
          return new Response(JSON.stringify({
            ok: true,
            allowed: body.action === "check" ? !blocked : true,
            reason: blocked ? "locked" : "allowed",
            retryAfterMs: blocked ? 60_000 : 0
          }), { status: 200 });
        }
      };
    }
  };
  return { namespace, actions, keys };
}

async function request(path, { method = "GET", body, cookie, csrf, origin = ORIGIN } = {}) {
  const headers = new Headers();
  if (origin) headers.set("Origin", origin);
  if (body !== undefined) headers.set("Content-Type", "application/json");
  if (cookie) headers.set("Cookie", cookie);
  if (csrf) headers.set("X-CSRF-Token", csrf);
  return new Request("https://preview.example" + path, {
    method, headers, body: body === undefined ? undefined : JSON.stringify(body)
  });
}

async function makeEnv(options = {}) {
  const RIRI6_DB = fakeDb();
  const limiter = fakeLimiter(options);
  const OWNER_PASSWORD_HASH = await createPasswordHash(PASSWORD);
  RIRI6_DB.credentials.set("ri6-owner", {
    owner_id: "ri6-owner",
    credential_hash: OWNER_PASSWORD_HASH,
    enabled: 1
  });
  return {
    env: {
      RIRI6_DB,
      OWNER_ID: "ri6-owner",
      OWNER_RATE_LIMIT_KEY: "test-only-hmac-key-long-enough-for-tests",
      RIRI6_APP_ORIGIN: ORIGIN,
      OWNER_LOGIN_LIMITER: limiter.namespace
    },
    db: RIRI6_DB,
    limiter
  };
}

test("rejects login from an untrusted origin", async () => {
  const { env, limiter } = await makeEnv();
  const response = await handleOwnerAuth(
    await request("/api/auth/login", { method: "POST", body: { password: PASSWORD }, origin: "https://evil.example" }),
    env
  );
  assert.equal(response.status, 403);
  assert.equal(limiter.actions.length, 0);
});

test("login requires a bounded JSON password request", async () => {
  const { env } = await makeEnv();
  const response = await handleOwnerAuth(
    new Request("https://preview.example/api/auth/login", {
      method: "POST",
      headers: { Origin: ORIGIN, "Content-Type": "text/plain" },
      body: "password"
    }),
    env
  );
  assert.equal(response.status, 400);
});

test("password-only login fails closed and never creates an owner session", async () => {
  const { env, db, limiter } = await makeEnv();
  const response = await handleOwnerAuth(
    await request("/api/auth/login", { method: "POST", body: { password: PASSWORD } }),
    env
  );
  assert.equal(response.status, 503);
  assert.deepEqual(await response.json(), { ok: false, error: "mfa_not_configured" });
  assert.equal(response.headers.get("set-cookie"), null);
  assert.equal(db.rows.length, 0);
  assert.deepEqual(limiter.actions.map(item => item.action), ["check", "success"]);
});

test("bootstrapped D1 owner credential is the only accepted credential source", async () => {
  const { env } = await makeEnv();
  const response = await handleOwnerAuth(
    await request("/api/auth/login", { method: "POST", body: { password: PASSWORD } }),
    env
  );
  assert.equal(response.status, 503);
  assert.deepEqual(await response.json(), { ok: false, error: "mfa_not_configured" });
});

test("invalid password increments the shared lockout counter", async () => {
  const { env, limiter } = await makeEnv();
  const response = await handleOwnerAuth(
    await request("/api/auth/login", { method: "POST", body: { password: "Wrong-Password-123!" } }),
    env
  );
  assert.equal(response.status, 401);
  assert.deepEqual(limiter.actions.map(item => item.action), ["check", "failure"]);
  assert.equal(limiter.actions[0].key, limiter.actions[1].key);
});

test("blocked login fails before password verification", async () => {
  const { env, limiter } = await makeEnv({ blocked: true });
  const response = await handleOwnerAuth(
    await request("/api/auth/login", { method: "POST", body: { password: PASSWORD } }),
    env
  );
  assert.equal(response.status, 429);
  assert.equal(limiter.actions.length, 1);
});

test("session endpoint rejects unauthenticated requests and logout requires a session-bound CSRF token", async () => {
  const { env } = await makeEnv();
  const login = await handleOwnerAuth(
    await request("/api/auth/login", { method: "POST", body: { password: PASSWORD } }),
    env
  );
  assert.equal(login.status, 503);
  assert.equal(login.headers.get("set-cookie"), null);
  const session = await handleOwnerAuth(await request("/api/auth/session"), env);
  assert.equal(session.status, 401);

  const invalidCookieLogout = await handleOwnerAuth(
    await request("/api/auth/logout", { method: "POST", body: {}, cookie: "__Host-riri6_session=" + "A".repeat(43) }),
    env
  );
  assert.equal(invalidCookieLogout.status, 403);
  assert.equal((await invalidCookieLogout.json()).error, "csrf_validation_failed");
});

test("valid MFA session receives a CSRF token and can revoke only that session", async () => {
  const { env, db } = await makeEnv();
  const created = await createOwnerSession(env, "ri6-owner", { mfaVerified: true });
  const cookie = created.cookie.split(";")[0];
  const sessionResponse = await handleOwnerAuth(
    await request("/api/auth/session", { cookie }),
    env
  );
  assert.equal(sessionResponse.status, 200);
  const session = await sessionResponse.json();
  assert.equal(session.authenticated, true);
  assert.equal(session.mfaVerified, true);
  assert.match(session.csrfToken, /^[A-Za-z0-9_-]{43}$/);

  const missingToken = await handleOwnerAuth(
    await request("/api/auth/logout", { method: "POST", body: {}, cookie }),
    env
  );
  assert.equal(missingToken.status, 403);
  assert.equal(db.rows[0].revoked_at, null);

  const mismatch = await handleOwnerAuth(
    await request("/api/auth/logout", { method: "POST", body: {}, cookie, csrf: "A".repeat(43) }),
    env
  );
  assert.equal(mismatch.status, 403);
  assert.equal(db.rows[0].revoked_at, null);

  const logout = await handleOwnerAuth(
    await request("/api/auth/logout", { method: "POST", body: {}, cookie, csrf: session.csrfToken }),
    env
  );
  assert.equal(logout.status, 200);
  assert.equal((await logout.json()).revoked, true);
  assert.ok(db.rows[0].revoked_at);
});
test("fails closed when owner auth secrets or limiter binding are missing", async () => {
  const { env } = await makeEnv();
  delete env.OWNER_LOGIN_LIMITER;
  const response = await handleOwnerAuth(
    await request("/api/auth/login", { method: "POST", body: { password: PASSWORD } }),
    env
  );
  assert.equal(response.status, 503);
});

test("fails closed when the HMAC rate-limit secret is too short", async () => {
  const { env } = await makeEnv();
  env.OWNER_RATE_LIMIT_KEY = "weak";
  const response = await handleOwnerAuth(
    await request("/api/auth/login", { method: "POST", body: { password: PASSWORD } }),
    env
  );
  assert.equal(response.status, 503);
  assert.equal((await response.json()).error, "login_temporarily_unavailable");
});


test("logout rejects an untrusted origin without revoking any session", async () => {
  const { env, db } = await makeEnv();
  const response = await handleOwnerAuth(
    await request("/api/auth/logout", { method: "POST", body: {}, cookie: "__Host-riri6_session=" + "A".repeat(43), origin: "https://attacker.example" }),
    env
  );
  assert.equal(response.status, 403);
  assert.equal(db.rows.length, 0);
});
test("session endpoint rejects a cookie belonging to a different owner", async () => {
  const { env } = await makeEnv();
  env.OWNER_ID = "different-owner";
  const response = await handleOwnerAuth(
    await request("/api/auth/session", { cookie: "__Host-riri6_session=" + "A".repeat(43) }),
    env
  );
  assert.equal(response.status, 401);
  assert.equal((await response.json()).authenticated, false);
});
test("unsupported auth methods return 405 without changing session state", async () => {
  const { env, db } = await makeEnv();
  const response = await handleOwnerAuth(
    await request("/api/auth/login", { method: "GET" }),
    env
  );
  assert.equal(response.status, 405);
  assert.equal(db.rows.length, 0);
});


test("session endpoint fails closed when the session database lookup errors", async () => {
  const { env } = await makeEnv();
  env.RIRI6_DB = {
    prepare() {
      return { bind() { return this; }, async first() { throw new Error("sensitive database failure"); } };
    }
  };
  const response = await handleOwnerAuth(
    await request("/api/auth/session", { cookie: "__Host-riri6_session=" + "A".repeat(43) }),
    env
  );
  assert.equal(response.status, 503);
  assert.deepEqual(await response.json(), {
    ok: false,
    error: "auth_temporarily_unavailable"
  });
});

test("owner login fails closed when the D1 credential lookup errors even if a legacy hash is present", async () => {
  const { env } = await makeEnv();
  env.OWNER_PASSWORD_HASH = await createPasswordHash(PASSWORD);
  env.RIRI6_DB = {
    prepare() {
      return { bind() { return this; }, async first() { throw new Error("D1 unavailable"); } };
    }
  };
  const response = await handleOwnerAuth(
    await request("/api/auth/login", { method: "POST", body: { password: PASSWORD } }),
    env
  );
  assert.equal(response.status, 503);
  assert.deepEqual(await response.json(), { ok: false, error: "auth_not_configured" });
});
