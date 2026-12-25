import test from "node:test";
import assert from "node:assert/strict";
import { startTotpEnrollment, confirmTotpEnrollment } from "../src/auth/mfa-enrollment.js";
import { generateTotpCode } from "../src/auth/totp.js";

function fakeDb() {
  const credentials = new Map();
  const challenges = new Map();
  return {
    credentials,
    challenges,
    prepare(sql) {
      let args = [];
      return {
        bind(...values) { args = values; return this; },
        async run() {
          if (sql.startsWith("INSERT INTO owner_totp_credentials")) {
            const [owner, encrypted, created] = args;
            const existing = credentials.get(owner);
            if (existing?.mfa_enabled === 1) return { meta: { changes: 0 } };
            credentials.set(owner, { owner_id: owner, encrypted_secret: encrypted, last_used_counter: -1, mfa_enabled: 0, created_at: existing?.created_at ?? created, updated_at: created });
            return { meta: { changes: 1 } };
          }
          if (sql.startsWith("INSERT INTO owner_mfa_challenges")) {
            const [id, owner, created, expires] = args;
            challenges.set(id, { id, owner_id: owner, created_at: created, expires_at: expires, attempts: 0, consumed_at: null });
            return { meta: { changes: 1 } };
          }
          if (sql.startsWith("UPDATE owner_mfa_challenges SET attempts")) {
            const [id, owner, now, max] = args, row = challenges.get(id);
            if (!row || row.owner_id !== owner || row.expires_at <= now || row.consumed_at !== null || row.attempts >= max) return { meta: { changes: 0 } };
            row.attempts++;
            return { meta: { changes: 1 } };
          }
          if (sql.startsWith("UPDATE owner_totp_credentials SET last_used_counter")) {
            const [counter, updated, owner] = args, row = credentials.get(owner);
            if (!row || row.mfa_enabled !== 0 || row.last_used_counter >= counter) return { meta: { changes: 0 } };
            row.last_used_counter = counter;
            row.mfa_enabled = 1;
            row.updated_at = updated;
            return { meta: { changes: 1 } };
          }
          if (sql.startsWith("UPDATE owner_mfa_challenges SET consumed_at")) {
            const [now, id, owner] = args, row = challenges.get(id);
            if (!row || row.owner_id !== owner || row.consumed_at !== null || row.expires_at <= now) return { meta: { changes: 0 } };
            row.consumed_at = now;
            return { meta: { changes: 1 } };
          }
          return { meta: { changes: 0 } };
        },
        async first() {
          if (sql.includes("FROM owner_totp_credentials")) {
            const row = credentials.get(args[0]);
            return row?.mfa_enabled === 0 ? row : null;
          }
          return null;
        }
      };
    }
  };
}

async function setup(now = 1_700_000_000_000) {
  const rawKey = crypto.getRandomValues(new Uint8Array(32));
  const encoded = btoa(String.fromCharCode(...rawKey)).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/g, "");
  const db = fakeDb();
  return { env: { RIRI6_DB: db, OWNER_TOTP_ENCRYPTION_KEY: encoded }, db, ownerId: "owner-1", now };
}

test("enrollment provisions encrypted TOTP and enables MFA only after a valid code", async () => {
  const ctx = await setup();
  const enrollment = await startTotpEnrollment(ctx.env, ctx.ownerId, ctx.now);
  assert.match(enrollment.provisioningUri, /^otpauth:\/\/totp\//);
  assert.equal(ctx.db.credentials.get(ctx.ownerId).mfa_enabled, 0);
  const code = await generateTotpCode(enrollment.manualEntryKey, ctx.now);
  assert.equal(await confirmTotpEnrollment(ctx.env, ctx.ownerId, enrollment.challengeId, code, ctx.now), true);
  assert.equal(ctx.db.credentials.get(ctx.ownerId).mfa_enabled, 1);
  assert.notEqual(ctx.db.credentials.get(ctx.ownerId).encrypted_secret, enrollment.manualEntryKey);
});

test("wrong codes are bounded and cannot enable MFA", async () => {
  const ctx = await setup();
  const enrollment = await startTotpEnrollment(ctx.env, ctx.ownerId, ctx.now);
  for (let i = 0; i < 5; i++) {
    assert.equal(await confirmTotpEnrollment(ctx.env, ctx.ownerId, enrollment.challengeId, "000000", ctx.now), false);
  }
  assert.equal(ctx.db.challenges.get(enrollment.challengeId).attempts, 5);
  assert.equal(ctx.db.credentials.get(ctx.ownerId).mfa_enabled, 0);
  const valid = await generateTotpCode(enrollment.manualEntryKey, ctx.now);
  assert.equal(await confirmTotpEnrollment(ctx.env, ctx.ownerId, enrollment.challengeId, valid, ctx.now), false);
});

test("expired and owner-mismatched enrollment challenges are rejected", async () => {
  const ctx = await setup();
  const enrollment = await startTotpEnrollment(ctx.env, ctx.ownerId, ctx.now);
  const code = await generateTotpCode(enrollment.manualEntryKey, ctx.now);
  assert.equal(await confirmTotpEnrollment(ctx.env, ctx.ownerId, enrollment.challengeId, code, ctx.now + 600_001), false);
  assert.equal(await confirmTotpEnrollment(ctx.env, "other-owner", enrollment.challengeId, code, ctx.now), false);
  assert.equal(ctx.db.credentials.get(ctx.ownerId).mfa_enabled, 0);
});

test("enrollment confirmation is one-time and rejects replay", async () => {
  const ctx = await setup();
  const enrollment = await startTotpEnrollment(ctx.env, ctx.ownerId, ctx.now);
  const code = await generateTotpCode(enrollment.manualEntryKey, ctx.now);
  assert.equal(await confirmTotpEnrollment(ctx.env, ctx.ownerId, enrollment.challengeId, code, ctx.now), true);
  assert.equal(await confirmTotpEnrollment(ctx.env, ctx.ownerId, enrollment.challengeId, code, ctx.now), false);
});

test("cannot replace an already enabled owner TOTP credential", async () => {
  const ctx = await setup();
  const enrollment = await startTotpEnrollment(ctx.env, ctx.ownerId, ctx.now);
  const code = await generateTotpCode(enrollment.manualEntryKey, ctx.now);
  assert.equal(await confirmTotpEnrollment(ctx.env, ctx.ownerId, enrollment.challengeId, code, ctx.now), true);
  await assert.rejects(() => startTotpEnrollment(ctx.env, ctx.ownerId, ctx.now + 1));
});
