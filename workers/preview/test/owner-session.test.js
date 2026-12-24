import test from "node:test";
import assert from "node:assert/strict";
import {
  createOwnerSession,
  getOwnerSession,
  readCookie,
  revokeOwnerSession,
  serializeSessionCookie
} from "../src/auth/owner-session.js";

function fakeDb() {
  const rows = [];
  const calls = [];
  return {
    rows,
    calls,
    prepare(sql) {
      let values = [];
      return {
        bind(...args) { values = args; return this; },
        async run() {
          calls.push({ sql, values });
          if (sql.startsWith("INSERT INTO owner_sessions")) {
            rows.push({
              id: values[0], owner_id: values[1], token_digest: values[2],
              created_at: values[3], expires_at: values[4], revoked_at: null, mfa_verified: values[5] ?? 0
            });
            return { meta: { changes: 1 } };
          }
          if (sql.startsWith("UPDATE owner_sessions")) {
            const row = rows.find(item => item.token_digest === values[1] && item.revoked_at === null);
            if (row) row.revoked_at = values[0];
            return { meta: { changes: row ? 1 : 0 } };
          }
        },
        async first() {
          calls.push({ sql, values });
          if (sql.includes("FROM owner_sessions")) {
            return rows.find(row => row.token_digest === values[0] && row.revoked_at === null && row.expires_at > values[1]) ?? null;
          }
          return null;
        }
      };
    }
  };
}

test("session cookie is HttpOnly, Secure and host-only", () => {
  const token = "a".repeat(43);
  const cookie = serializeSessionCookie(token);
  assert.match(cookie, /^__Host-riri6_session=/);
  assert.match(cookie, /HttpOnly/);
  assert.match(cookie, /Secure/);
  assert.match(cookie, /Path=\//);
  assert.doesNotMatch(cookie, /Domain=/);
});

test("cookie parser handles multiple cookies and missing values", () => {
  assert.equal(readCookie("theme=dark; __Host-riri6_session=abc; mode=x", "__Host-riri6_session"), "abc");
  assert.equal(readCookie("theme=dark", "__Host-riri6_session"), null);
});

test("creates a session storing only the digest, then authenticates it", async () => {
  const db = fakeDb();
  const created = await createOwnerSession({ RIRI6_DB: db }, "owner-123");
  assert.equal(created.token.length, 43);
  assert.equal(db.rows.length, 1);
  assert.notEqual(db.rows[0].token_digest, created.token);
  assert.equal(db.rows[0].token_digest, created.tokenDigest);

  const session = await getOwnerSession(
    { RIRI6_DB: db },
    `__Host-riri6_session=${created.token}`
  );
  assert.equal(session.owner_id, "owner-123");
});

test("rejects malformed, expired and revoked sessions", async () => {
  const db = fakeDb();
  assert.equal(await getOwnerSession({ RIRI6_DB: db }, "__Host-riri6_session=bad"), null);
  const created = await createOwnerSession({ RIRI6_DB: db }, "owner-123");
  const expired = await getOwnerSession(
    { RIRI6_DB: db },
    `__Host-riri6_session=${created.token}`,
    { now: new Date("2999-01-01T00:00:00.000Z") }
  );
  assert.equal(expired, null);
  await revokeOwnerSession({ RIRI6_DB: db }, `__Host-riri6_session=${created.token}`);
  assert.equal(await getOwnerSession({ RIRI6_DB: db }, `__Host-riri6_session=${created.token}`), null);
});

test("rejects invalid owner IDs and excessive session durations", async () => {
  const db = fakeDb();
  await assert.rejects(() => createOwnerSession({ RIRI6_DB: db }, ""), /invalid_owner_id/);
  await assert.rejects(() => createOwnerSession({ RIRI6_DB: db }, "owner-1", { sessionHours: 1000 }), /invalid_session_duration/);
});


test("persists session timestamps as integer milliseconds for the staging D1 schema", async () => {
  const db = fakeDb();
  const created = await createOwnerSession({ RIRI6_DB: db }, "owner-123", { sessionHours: 2 });
  const insert = db.calls.find(call => call.sql.startsWith("INSERT INTO owner_sessions"));
  assert.equal(Number.isInteger(insert.values[3]), true);
  assert.equal(Number.isInteger(insert.values[4]), true);
  assert.equal(insert.values[4] - insert.values[3], 2 * 60 * 60 * 1000);
  assert.equal(created.expiresAt, new Date(insert.values[4]).toISOString());
  await revokeOwnerSession({ RIRI6_DB: db }, `__Host-riri6_session=${created.token}`);
  const update = db.calls.find(call => call.sql.startsWith("UPDATE owner_sessions"));
  assert.equal(Number.isInteger(update.values[0]), true);
});


test("new sessions are not MFA-verified unless the caller supplies verified MFA state", async () => {
  const db = fakeDb();
  await createOwnerSession({ RIRI6_DB: db }, "owner-password-only");
  assert.equal(db.rows[0].mfa_verified, 0);
  await createOwnerSession({ RIRI6_DB: db }, "owner-after-mfa", { mfaVerified: true });
  assert.equal(db.rows[1].mfa_verified, 1);
  const insert = db.calls.filter(call => call.sql.startsWith("INSERT INTO owner_sessions"));
  assert.equal(insert[0].values[5], false === true ? 1 : 0);
  assert.equal(insert[1].values[5], 1);
});
