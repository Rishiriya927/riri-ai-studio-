import type { OwnerSession } from "./session";

export interface SessionCreationRepository {
  create(session: OwnerSession): Promise<void>;
}

export interface IssuedOwnerSession {
  session: OwnerSession;
  token: string;
}

const MAX_SESSION_TTL_MS = 24 * 60 * 60 * 1000;

function toHex(bytes: Uint8Array): string {
  return Array.from(bytes, value => value.toString(16).padStart(2, "0")).join("");
}

/**
 * Creates a high-entropy opaque session token and persists only its SHA-256
 * digest. The issued session is deliberately not MFA-verified.
 *
 * This primitive must only be called after server-side owner credential
 * verification. It does not implement credential or MFA verification.
 */
export async function issueOwnerSession(
  ownerId: string,
  repository: SessionCreationRepository,
  now = Date.now(),
  ttlMs = 30 * 60 * 1000,
): Promise<IssuedOwnerSession> {
  if (typeof ownerId !== "string" || !ownerId.trim()) {
    throw new Error("Owner id is required");
  }
  if (!Number.isFinite(now) || now < 0) {
    throw new Error("Invalid session creation timestamp");
  }
  if (!Number.isSafeInteger(ttlMs) || ttlMs <= 0 || ttlMs > MAX_SESSION_TTL_MS) {
    throw new Error("Invalid session lifetime");
  }
  if (!globalThis.crypto?.getRandomValues || !globalThis.crypto?.subtle || !globalThis.crypto?.randomUUID) {
    throw new Error("Secure session cryptography is unavailable");
  }

  const random = new Uint8Array(32);
  globalThis.crypto.getRandomValues(random);
  const token = toHex(random);
  const digestBytes = await globalThis.crypto.subtle.digest("SHA-256", new TextEncoder().encode(token));
  const tokenDigest = toHex(new Uint8Array(digestBytes));
  const session: OwnerSession = {
    id: globalThis.crypto.randomUUID(),
    ownerId: ownerId.trim(),
    tokenDigest,
    createdAt: now,
    expiresAt: now + ttlMs,
    mfaVerified: false,
  };

  await repository.create(session);
  return { session, token };
}
