import test from "node:test";
import assert from "node:assert/strict";
import { createMfaChallenge, verifyMfaChallenge } from "../src/auth/mfa-challenge.js";
import { generateTotpCode, generateTotpSecret } from "../src/auth/totp.js";
import { encryptTotpSecret, importTotpEncryptionKey } from "../src/auth/totp-vault.js";

function fakeDb({ ownerId, encryptedSecret, enabled = 1 } = {}) {
  const challenges = new Map();
  const credential = { owner_id: ownerId, encrypted_secret: encryptedSecret, mfa_enabled: enabled, last_used_counter: -1 };
  return {
    challenges,
    credential,
    prepare(sql) {
      let args = [];
      return {
        bind(...values) { args = values; return this; },
        async run() {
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
          if (sql.startsWith("UPDATE owner_totp_credentials")) {
            const [counter, updated, owner] = args;
            if (credential.owner_id !== owner || credential.mfa_enabled !== 1 || credential.last_used_counter >= counter) return { meta: { changes: 0 } };
            credential.last_used_counter = counter;
            credential.updated_at = updated;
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
            return credential.owner_id === args[0] && credential.mfa_enabled === 1 ? credential : null;
          }
          return null;
        }
      };
    }
  };
}

async function setup(now = 1_700_000_000_000) {
  const ownerId = "owner-1";
  const secret = generateTotpSecret();
  const rawKey = crypto.getRandomValues(new Uint8Array(32));
  const key = await importTotpEncryptionKey(rawKey);
  const encryptedSecret = await encryptTotpSecret(ownerId, secret, key);
  const encodedKey = btoa(String.fromCharCode(...rawKey)).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/g, "");
  const db = fakeDb({ ownerId, encryptedSecret });
  const env = { RIRI6_DB: db, OWNER_TOTP_ENCRYPTION_KEY: encodedKey };
  return { env, db, ownerId, secret, now };
}

test("valid enrolled TOTP consumes challenge and counter exactly once", async () => {
  const ctx = await setup(), challenge = await createMfaChallenge(ctx.env, ctx.ownerId, ctx.now);
  const code = await generateTotpCode(ctx.secret, ctx.now);
  assert.equal(await verifyMfaChallenge(ctx.env, ctx.ownerId, challenge.challengeId, code, ctx.now), true);
  assert.equal(await verifyMfaChallenge(ctx.env, ctx.ownerId, challenge.challengeId, code, ctx.now), false);
  assert.notEqual(ctx.db.challenges.get(challenge.challengeId).consumed_at, null);
});

test("wrong TOTP increments bounded challenge attempts without consuming the challenge", async () => {
  const ctx = await setup(), challenge = await createMfaChallenge(ctx.env, ctx.ownerId, ctx.now);
  assert.equal(await verifyMfaChallenge(ctx.env, ctx.ownerId, challenge.challengeId, "000000", ctx.now), false);
  assert.equal(ctx.db.challenges.get(challenge.challengeId).attempts, 1);
  assert.equal(ctx.db.challenges.get(challenge.challengeId).consumed_at, null);
});

test("expired challenge and owner mismatch are rejected", async () => {
  const ctx = await setup(), challenge = await createMfaChallenge(ctx.env, ctx.ownerId, ctx.now);
  const code = await generateTotpCode(ctx.secret, ctx.now);
  assert.equal(await verifyMfaChallenge(ctx.env, ctx.ownerId, challenge.challengeId, code, ctx.now + 300_001), false);
  assert.equal(await verifyMfaChallenge(ctx.env, "another-owner", challenge.challengeId, code, ctx.now), false);
});

test("missing encryption key and disabled MFA credential fail closed", async () => {
  const ctx = await setup(), challenge = await createMfaChallenge(ctx.env, ctx.ownerId, ctx.now);
  delete ctx.env.OWNER_TOTP_ENCRYPTION_KEY;
  assert.equal(await verifyMfaChallenge(ctx.env, ctx.ownerId, challenge.challengeId, "123456", ctx.now), false);
  const disabled = await setup();
  disabled.db.credential.mfa_enabled = 0;
  const other = await createMfaChallenge(disabled.env, disabled.ownerId, disabled.now);
  assert.equal(await verifyMfaChallenge(disabled.env, disabled.ownerId, other.challengeId, "123456", disabled.now), false);
});

test("challenge locks after five failed codes and rejects later attempts", async () => {
  const ctx = await setup(), challenge = await createMfaChallenge(ctx.env, ctx.ownerId, ctx.now);
  const validCode = await generateTotpCode(ctx.secret, ctx.now);
  const wrongCode = validCode === "000000" ? "000001" : "000000";
  for (let attempt = 0; attempt < 5; attempt++) {
    assert.equal(await verifyMfaChallenge(ctx.env, ctx.ownerId, challenge.challengeId, wrongCode, ctx.now), false);
  }
  assert.equal(ctx.db.challenges.get(challenge.challengeId).attempts, 5);
  assert.equal(await verifyMfaChallenge(ctx.env, ctx.ownerId, challenge.challengeId, validCode, ctx.now), false);
  assert.equal(ctx.db.challenges.get(challenge.challengeId).attempts, 5);
});

test("concurrent verification of one challenge permits at most one success", async () => {
  const ctx = await setup(), challenge = await createMfaChallenge(ctx.env, ctx.ownerId, ctx.now);
  const code = await generateTotpCode(ctx.secret, ctx.now);
  const results = await Promise.all([
    verifyMfaChallenge(ctx.env, ctx.ownerId, challenge.challengeId, code, ctx.now),
    verifyMfaChallenge(ctx.env, ctx.ownerId, challenge.challengeId, code, ctx.now)
  ]);
  assert.equal(results.filter(Boolean).length, 1);
  assert.equal(ctx.db.challenges.get(challenge.challengeId).consumed_at !== null, true);
});
