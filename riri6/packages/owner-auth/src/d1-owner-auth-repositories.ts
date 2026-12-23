import type { D1DatabaseLike } from "../../finance-ledger/src/d1-repository";
import { verifyTotp, type TotpCounterRepository } from "./totp";
import type {
  AuthenticationAttemptContext,
  CredentialVerificationResult,
  OwnerCredentialInput,
  OwnerCredentialVerifier,
  MfaChallenge,
} from "./authentication-contracts";

const PBKDF2_MIN_ITERATIONS = 310_000;
const PBKDF2_MAX_ITERATIONS = 1_000_000;

function ownedBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

function constantTimeEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let mismatch = 0;
  for (let i = 0; i < a.length; i++) mismatch |= a[i] ^ b[i];
  return mismatch === 0;
}

function fromBase64Url(value: string): Uint8Array {
  if (!/^[A-Za-z0-9_-]+$/.test(value)) throw new Error("Invalid credential hash encoding");
  const normalized = value.replaceAll("-", "+").replaceAll("_", "/");
  const binary = atob(normalized + "=".repeat((4 - normalized.length % 4) % 4));
  return Uint8Array.from(binary, char => char.charCodeAt(0));
}

/** Verify PBKDF2-SHA256 credential hashes stored in D1; plaintext is never persisted. */
export async function hashOwnerCredential(credential: string, iterations = PBKDF2_MIN_ITERATIONS): Promise<string> {
  if (typeof credential !== "string" || credential.length < 12 || credential.length > 1024) throw new Error("Owner credential must be 12-1024 characters");
  if (!Number.isSafeInteger(iterations) || iterations < PBKDF2_MIN_ITERATIONS || iterations > PBKDF2_MAX_ITERATIONS) throw new Error("Invalid PBKDF2 iteration count");
  const salt = new Uint8Array(16);
  crypto.getRandomValues(salt);
  const material = await crypto.subtle.importKey("raw", ownedBuffer(new TextEncoder().encode(credential)), "PBKDF2", false, ["deriveBits"]);
  const derived = new Uint8Array(await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt: ownedBuffer(salt), iterations }, material, 256));
  const encode = (bytes: Uint8Array) => { let binary = ""; for (const byte of bytes) binary += String.fromCharCode(byte); return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", ""); };
  return "pbkdf2-sha256$" + iterations + "$" + encode(salt) + "$" + encode(derived);
}

const LOGIN_WINDOW_MS = 15 * 60 * 1000;
const LOGIN_MAX_ATTEMPTS = 10;

/**
 * Persistent per-source login throttle. Only a SHA-256 digest of the server-derived
 * source key is stored; the raw address/key is never persisted by this adapter.
 */
export class D1OwnerLoginRateLimiter {
  constructor(private readonly db: D1DatabaseLike) {}

  async allow(sourceKey: string, now = Date.now()): Promise<boolean> {
    if (typeof sourceKey !== "string" || !sourceKey.trim() || sourceKey.length > 256 ||
        !Number.isSafeInteger(now) || now < 0) return false;
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(sourceKey));
    const sourceHash = Array.from(new Uint8Array(digest), value => value.toString(16).padStart(2, "0")).join("");
    const windowStart = now - LOGIN_WINDOW_MS;
    const written = await this.db.prepare(
      "INSERT INTO owner_auth_attempt_limits (source_key_hash, window_started_at, attempts, updated_at) VALUES (?, ?, 1, ?) " +
      "ON CONFLICT(source_key_hash) DO UPDATE SET " +
      "attempts = CASE WHEN owner_auth_attempt_limits.window_started_at <= ? THEN 1 ELSE owner_auth_attempt_limits.attempts + 1 END, " +
      "window_started_at = CASE WHEN owner_auth_attempt_limits.window_started_at <= ? THEN ? ELSE owner_auth_attempt_limits.window_started_at END, " +
      "updated_at = excluded.updated_at"
    ).bind(sourceHash, now, now, windowStart, windowStart, now).run();
    if (!written.success) throw new Error("Owner login rate limit could not be recorded");
    const row = await this.db.prepare(
      "SELECT attempts, window_started_at FROM owner_auth_attempt_limits WHERE source_key_hash = ? LIMIT 1"
    ).bind(sourceHash).first<{ attempts: number; window_started_at: number }>();
    if (!row || !Number.isSafeInteger(row.attempts) || !Number.isSafeInteger(row.window_started_at)) {
      throw new Error("Owner login rate limit state is invalid");
    }
    return row.window_started_at > windowStart && row.attempts <= LOGIN_MAX_ATTEMPTS;
  }
}

export class D1OwnerCredentialVerifier implements OwnerCredentialVerifier {
  private readonly rateLimiter: D1OwnerLoginRateLimiter;

  constructor(private readonly db: D1DatabaseLike) {
    this.rateLimiter = new D1OwnerLoginRateLimiter(db);
  }

  async verify(input: OwnerCredentialInput, context: AuthenticationAttemptContext): Promise<CredentialVerificationResult> {
    if (!context || typeof context.sourceKey !== "string" ||
        !await this.rateLimiter.allow(context.sourceKey)) return { ok: false };
    if (!input || typeof input.credential !== "string" || input.credential.length < 12 || input.credential.length > 1024) return { ok: false };
    const row = await this.db.prepare(
      "SELECT owner_id, credential_hash FROM owner_credentials WHERE enabled = 1 LIMIT 1"
    ).first<{ owner_id: string; credential_hash: string }>();
    if (!row || typeof row.owner_id !== "string" || !row.owner_id.trim()) return { ok: false };
    const parts = row.credential_hash.split("$");
    if (parts.length !== 4 || parts[0] !== "pbkdf2-sha256") return { ok: false };
    const iterations = Number(parts[1]);
    if (!Number.isSafeInteger(iterations) || iterations < PBKDF2_MIN_ITERATIONS || iterations > PBKDF2_MAX_ITERATIONS) return { ok: false };
    let salt: Uint8Array, expected: Uint8Array;
    try { salt = fromBase64Url(parts[2]); expected = fromBase64Url(parts[3]); } catch { return { ok: false }; }
    if (salt.byteLength < 16 || salt.byteLength > 64 || expected.byteLength !== 32) return { ok: false };
    const material = await crypto.subtle.importKey("raw", ownedBuffer(new TextEncoder().encode(input.credential)), "PBKDF2", false, ["deriveBits"]);
    const derived = new Uint8Array(await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt: ownedBuffer(salt), iterations }, material, 256));
    return constantTimeEqual(derived, expected) ? { ok: true, ownerId: row.owner_id } : { ok: false };
  }
}

/**
 * D1-backed short-lived, attempt-limited, one-use MFA challenges.
 * Caller must verify TOTP and consume its replay counter before consumeSuccess.
 */
export class D1OwnerMfaChallengeRepository {
  constructor(private readonly db: D1DatabaseLike, private readonly ttlMs = 5 * 60 * 1000, private readonly maxAttempts = 5) {
    if (!Number.isSafeInteger(ttlMs) || ttlMs < 30_000 || ttlMs > 10 * 60 * 1000) throw new Error("Invalid MFA challenge lifetime");
    if (!Number.isSafeInteger(maxAttempts) || maxAttempts < 1 || maxAttempts > 10) throw new Error("Invalid MFA attempt limit");
  }

  async begin(ownerId: string, context: AuthenticationAttemptContext): Promise<MfaChallenge> {
    if (!ownerId.trim() || !context.attemptId.trim()) throw new Error("Owner and attempt identifiers are required");
    const now = Date.now();
    const challenge: MfaChallenge = { id: crypto.randomUUID(), ownerId: ownerId.trim(), attemptId: context.attemptId, expiresAt: now + this.ttlMs };
    const result = await this.db.prepare(
      "INSERT INTO owner_mfa_challenges (id, owner_id, attempt_id, created_at, expires_at, attempts, consumed_at) VALUES (?, ?, ?, ?, ?, 0, NULL)"
    ).bind(challenge.id, challenge.ownerId, challenge.attemptId, now, challenge.expiresAt).run();
    if (!result.success || (result.meta?.changes ?? 0) !== 1) throw new Error("MFA challenge could not be created");
    return challenge;
  }

  /** Record a failed TOTP attempt. Call only after cryptographic TOTP verification failed. */
  async recordFailedAttempt(ownerId: string, challengeId: string, attemptId: string): Promise<boolean> {
    if (!ownerId.trim() || !challengeId.trim() || !attemptId.trim()) return false;
    const now = Date.now();
    const result = await this.db.prepare(
      "UPDATE owner_mfa_challenges SET attempts = attempts + 1 WHERE id = ? AND owner_id = ? AND attempt_id = ? AND consumed_at IS NULL AND expires_at > ? AND attempts < ?"
    ).bind(challengeId, ownerId, attemptId, now, this.maxAttempts).run();
    if (!result.success) throw new Error("MFA challenge attempt update failed");
    return (result.meta?.changes ?? 0) === 1;
  }

  /** Verify RFC 6238, consume the replay counter, then atomically consume this challenge. */
  async verifyTotpChallenge(
    ownerId: string,
    challengeId: string,
    attemptId: string,
    decryptedSecret: string,
    suppliedCode: string,
    counterRepository: TotpCounterRepository,
    now = Date.now(),
  ): Promise<boolean> {
    if (!ownerId.trim() || !challengeId.trim() || !attemptId.trim() || !/^\d{6}$/.test(suppliedCode)) return false;
    const row = await this.db.prepare(
      "SELECT owner_id, attempt_id, expires_at, attempts, consumed_at FROM owner_mfa_challenges WHERE id = ? LIMIT 1"
    ).bind(challengeId).first<{owner_id:string;attempt_id:string;expires_at:number;attempts:number;consumed_at:number|null}>();
    if (!row || row.owner_id !== ownerId || row.attempt_id !== attemptId || row.expires_at <= now ||
        row.attempts >= this.maxAttempts || row.consumed_at !== null) return false;
    const result = await verifyTotp(ownerId, decryptedSecret, suppliedCode, counterRepository, now);
    if (!result.ok) {
      await this.recordFailedAttempt(ownerId, challengeId, attemptId);
      return false;
    }
    return this.consumeSuccess(ownerId, challengeId, attemptId, now);
  }

  private async consumeSuccess(ownerId: string, challengeId: string, attemptId: string, now = Date.now()): Promise<boolean> {
    const result = await this.db.prepare(
      "UPDATE owner_mfa_challenges SET consumed_at = ? WHERE id = ? AND owner_id = ? AND attempt_id = ? AND consumed_at IS NULL AND expires_at > ? AND attempts < ?"
    ).bind(now, challengeId, ownerId, attemptId, now, this.maxAttempts).run();
    if (!result.success) throw new Error("MFA challenge consumption failed");
    return (result.meta?.changes ?? 0) === 1;
  }
}
