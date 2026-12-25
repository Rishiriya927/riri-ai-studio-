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
              created_at: values[3], expires_at: values[4], revoked_at: null, mfa_verified: 1
            });
            return { meta: { changes: 1 } };
          }
          if (sql.startsWith("UPDATE owner_sessions")) {
            const row = rows.find(item => item.token_digest === values[1] &&
              item.revoked_at === null && item.expires_at > values[0]);
            if (row) row.revoked_at = values[0];
            return { meta: { changes: row ? 1 : 0 } };
          }
          return { meta: { changes: 0 } };
        },
        async first() {
          calls.push({ sql, values });
          if (sql.includes("FROM owner_sessions")) {
            return rows.find(row => row.token_digest === values[0] && row.revoked_at === null &&
              row.expires_at > values[1] && row.mfa_verified === 1) ?? null;
          }
          return null;
        }
      };
    }
  };
}

test("session cookie is host-only, HttpOnly, Secure and SameSite=Strict", () => {
  const cookie = serializeSessionCookie("a".repeat(43));
  assert.match(cookie, /^__Host-riri6_session=/);
  assert.match(cookie, /HttpOnly/);
  assert.match(cookie, /Secure/);
  assert.match(cookie, /SameSite=Strict/);
  assert.match(cookie, /Path=\//);
  assert.doesNotMatch(cookie, /Domain=/);
  assert.throws(() => serializeSessionCookie("a".repeat(43), { sameSite: "Lax" }), /invalid_same_site/);
  assert.throws(() => serializeSessionCookie("a".repeat(43), { name: "riri_session" }), /invalid_cookie_name/);
});

test("cookie parser handles multiple cookies and missing values", () => {
  assert.equal(readCookie("theme=dark; __Host-riri6_session=abc; mode=x"), "abc");
  assert.equal(readCookie("theme=dark"), null);
});

test("creates a random opaque session and stores only its SHA-256 digest", async () => {
  const db = fakeDb();
  const created = await createOwnerSession({ RIRI6_DB: db }, "owner-123", { mfaVerified: true });
  assert.equal(created.token.length, 43);
  assert.equal(db.rows.length, 1);
  assert.notEqual(db.rows[0].token_digest, created.token);
  assert.equal(db.rows[0].token_digest, created.tokenDigest);
  assert.equal(db.rows[0].mfa_verified, 1);
  const session = await getOwnerSession({ RIRI6_DB: db }, `__Host-riri6_session=${created.token}`);
  assert.equal(session.owner_id, "owner-123");
});

test("rejects password-only session creation and invalid owner or duration", async () => {
  const db = fakeDb();
  await assert.rejects(() => createOwnerSession({ RIRI6_DB: db }, "owner-password-only"), /mfa_verification_required/);
  await assert.rejects(() => createOwnerSession({ RIRI6_DB: db }, "", { mfaVerified: true }), /invalid_owner_id/);
  await assert.rejects(() => createOwnerSession({ RIRI6_DB: db }, "owner-1", { mfaVerified: true, sessionHours: 721 }), /invalid_session_duration/);
  assert.equal(db.rows.length, 0);
});

test("rejects malformed, expired and revoked sessions", async () => {
  const db = fakeDb();
  assert.equal(await getOwnerSession({ RIRI6_DB: db }, "__Host-riri6_session=bad"), null);
  const created = await createOwnerSession({ RIRI6_DB: db }, "owner-123", { mfaVerified: true });
  const expired = await getOwnerSession({ RIRI6_DB: db }, `__Host-riri6_session=${created.token}`, {
    now: new Date("2999-01-01T00:00:00.000Z")
  });
  assert.equal(expired, null);
  await revokeOwnerSession({ RIRI6_DB: db }, `__Host-riri6_session=${created.token}`);
  assert.equal(await getOwnerSession({ RIRI6_DB: db }, `__Host-riri6_session=${created.token}`), null);
});

test("revocation is idempotent and clears the browser cookie", async () => {
  const db = fakeDb();
  const created = await createOwnerSession({ RIRI6_DB: db }, "owner-123", { mfaVerified: true });
  const cookie = `__Host-riri6_session=${created.token}`;
  const first = await revokeOwnerSession({ RIRI6_DB: db }, cookie);
  const second = await revokeOwnerSession({ RIRI6_DB: db }, cookie);
  assert.equal(first.revoked, true);
  assert.equal(second.revoked, false);
  assert.match(first.cookie, /Max-Age=0/);
});

test("persists bounded session timestamps as integer milliseconds", async () => {
  const db = fakeDb();
  const created = await createOwnerSession({ RIRI6_DB: db }, "owner-123", { mfaVerified: true, sessionHours: 2 });
  const insert = db.calls.find(call => call.sql.startsWith("INSERT INTO owner_sessions"));
  assert.equal(Number.isInteger(insert.values[3]), true);
  assert.equal(Number.isInteger(insert.values[4]), true);
  assert.equal(insert.values[4] - insert.values[3], 2 * 60 * 60 * 1000);
  assert.equal(created.expiresAt, new Date(insert.values[4]).toISOString());
  assert.match(insert.sql, /mfa_verified\) VALUES .*1\)$/);
});
