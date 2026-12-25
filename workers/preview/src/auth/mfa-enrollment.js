import { generateTotpSecret, createTotpProvisioningUri, verifyTotp } from "./totp.js";
import { encryptTotpSecret, decryptTotpSecret, importTotpEncryptionKey } from "./totp-vault.js";
import { getTotpEncryptionKey } from "./mfa-challenge.js";

const ENROLLMENT_TTL_MS = 10 * 60 * 1000;
const MAX_ATTEMPTS = 5;

export async function startTotpEnrollment(env, ownerId, now = Date.now()) {
  if (!env?.RIRI6_DB || typeof ownerId !== "string" || !ownerId.trim() || !Number.isFinite(now)) {
    throw new TypeError("mfa_enrollment_unavailable");
  }
  const rawKey = getTotpEncryptionKey(env);
  const key = await importTotpEncryptionKey(rawKey);
  const secret = generateTotpSecret();
  const encryptedSecret = await encryptTotpSecret(ownerId, secret, key);
  const stored = await env.RIRI6_DB.prepare(
    "INSERT INTO owner_totp_credentials (owner_id, encrypted_secret, last_used_counter, mfa_enabled, created_at, updated_at) VALUES (?1, ?2, -1, 0, ?3, ?3) ON CONFLICT(owner_id) DO UPDATE SET encrypted_secret = excluded.encrypted_secret, last_used_counter = -1, updated_at = excluded.updated_at WHERE owner_totp_credentials.mfa_enabled = 0"
  ).bind(ownerId, encryptedSecret, now).run();
  if (Number(stored?.meta?.changes ?? stored?.changes ?? 0) !== 1) {
    throw new Error("mfa_already_enabled_or_enrollment_unavailable");
  }
  const challengeId = crypto.randomUUID();
  const expiresAt = now + ENROLLMENT_TTL_MS;
  await env.RIRI6_DB.prepare(
    "INSERT INTO owner_mfa_challenges (id, owner_id, attempt_id, created_at, expires_at, attempts, consumed_at) VALUES (?1, ?2, ?1, ?3, ?4, 0, NULL)"
  ).bind(challengeId, ownerId, now, expiresAt).run();
  return {
    challengeId,
    expiresAt: new Date(expiresAt).toISOString(),
    provisioningUri: createTotpProvisioningUri(secret, ownerId),
    manualEntryKey: secret
  };
}

export async function confirmTotpEnrollment(env, ownerId, challengeId, code, now = Date.now()) {
  if (!env?.RIRI6_DB || typeof ownerId !== "string" || !ownerId.trim() ||
      typeof challengeId !== "string" || !/^[0-9a-f-]{36}$/i.test(challengeId) ||
      typeof code !== "string" || !/^\d{6}$/.test(code) || !Number.isFinite(now)) return false;

  const claim = await env.RIRI6_DB.prepare(
    "UPDATE owner_mfa_challenges SET attempts = attempts + 1 WHERE id = ?1 AND owner_id = ?2 AND expires_at > ?3 AND consumed_at IS NULL AND attempts < ?4"
  ).bind(challengeId, ownerId, now, MAX_ATTEMPTS).run();
  if (Number(claim?.meta?.changes ?? claim?.changes ?? 0) !== 1) return false;

  const credential = await env.RIRI6_DB.prepare(
    "SELECT encrypted_secret FROM owner_totp_credentials WHERE owner_id = ?1 AND mfa_enabled = 0 LIMIT 1"
  ).bind(ownerId).first();
  if (!credential) return false;

  const key = await importTotpEncryptionKey(getTotpEncryptionKey(env));
  const secret = await decryptTotpSecret(ownerId, credential.encrypted_secret, key);
  const counterRepository = {
    async consumeCounter(id, counter) {
      const result = await env.RIRI6_DB.prepare(
        "UPDATE owner_totp_credentials SET last_used_counter = ?1, mfa_enabled = 1, updated_at = ?2 WHERE owner_id = ?3 AND mfa_enabled = 0 AND last_used_counter < ?1"
      ).bind(counter, now, id).run();
      return Number(result?.meta?.changes ?? result?.changes ?? 0) === 1;
    }
  };
  const valid = await verifyTotp(ownerId, secret, code, counterRepository, now);
  if (!valid) return false;

  const consumed = await env.RIRI6_DB.prepare(
    "UPDATE owner_mfa_challenges SET consumed_at = ?1 WHERE id = ?2 AND owner_id = ?3 AND consumed_at IS NULL AND expires_at > ?1"
  ).bind(now, challengeId, ownerId).run();
  return Number(consumed?.meta?.changes ?? consumed?.changes ?? 0) === 1;
}
