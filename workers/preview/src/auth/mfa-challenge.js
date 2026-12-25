import { verifyTotp } from "./totp.js";
import { decryptTotpSecret, importTotpEncryptionKey } from "./totp-vault.js";

const MAX_CHALLENGE_ATTEMPTS = 5;
const CHALLENGE_TTL_MS = 5 * 60 * 1000;

export function getTotpEncryptionKey(env) {
  const value = env?.OWNER_TOTP_ENCRYPTION_KEY ?? env?.TOTP_ENCRYPTION_KEY;
  if (typeof value !== "string" || !/^[A-Za-z0-9_-]{43}$/.test(value)) throw new TypeError("totp_key_invalid");
  const binary = atob(value.replace(/-/g, "+").replace(/_/g, "/") + "=");
  const bytes = Uint8Array.from(binary, char => char.charCodeAt(0));
  if (bytes.byteLength !== 32) throw new TypeError("totp_key_invalid");
  return bytes;
}

function decodeKey(value) {
  if (typeof value !== "string" || !/^[A-Za-z0-9_-]{43}$/.test(value)) throw new TypeError("totp_key_invalid");
  const binary = atob(value.replace(/-/g, "+").replace(/_/g, "/") + "=");
  const bytes = Uint8Array.from(binary, char => char.charCodeAt(0));
  if (bytes.byteLength !== 32) throw new TypeError("totp_key_invalid");
  return bytes;
}

export async function createMfaChallenge(env, ownerId, now = Date.now()) {
  if (!env?.RIRI6_DB || typeof ownerId !== "string" || !ownerId.trim()) throw new TypeError("mfa_unavailable");
  const id = crypto.randomUUID();
  const expiresAt = now + CHALLENGE_TTL_MS;
  await env.RIRI6_DB.prepare(
    "INSERT INTO owner_mfa_challenges (id, owner_id, attempt_id, created_at, expires_at, attempts, consumed_at) VALUES (?1, ?2, ?1, ?3, ?4, 0, NULL)"
  ).bind(id, ownerId, now, expiresAt).run();
  return { challengeId: id, expiresAt: new Date(expiresAt).toISOString() };
}

export async function verifyMfaChallenge(env, ownerId, challengeId, code, now = Date.now()) {
  if (!env?.RIRI6_DB || typeof ownerId !== "string" || typeof challengeId !== "string" ||
      !/^[0-9a-f-]{36}$/i.test(challengeId) || typeof code !== "string" || !/^\d{6}$/.test(code)) return false;
  const claim = await env.RIRI6_DB.prepare(
    "UPDATE owner_mfa_challenges SET attempts = attempts + 1 WHERE id = ?1 AND owner_id = ?2 AND expires_at > ?3 AND consumed_at IS NULL AND attempts < ?4"
  ).bind(challengeId, ownerId, now, MAX_CHALLENGE_ATTEMPTS).run();
  if (Number(claim?.meta?.changes ?? claim?.changes ?? 0) !== 1) return false;
  const credential = await env.RIRI6_DB.prepare(
    "SELECT encrypted_secret FROM owner_totp_credentials WHERE owner_id = ?1 AND mfa_enabled = 1 LIMIT 1"
  ).bind(ownerId).first();
  if (!credential || typeof (env.OWNER_TOTP_ENCRYPTION_KEY ?? env.TOTP_ENCRYPTION_KEY) !== "string") return false;
  const key = await importTotpEncryptionKey(getTotpEncryptionKey(env));
  const secret = await decryptTotpSecret(ownerId, credential.encrypted_secret, key);
  const counterRepository = {
    async consumeCounter(id, counter) {
      const result = await env.RIRI6_DB.prepare(
        "UPDATE owner_totp_credentials SET last_used_counter = ?1, updated_at = ?2 WHERE owner_id = ?3 AND mfa_enabled = 1 AND last_used_counter < ?1"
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
