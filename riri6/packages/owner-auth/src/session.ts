export interface OwnerSession {
  id: string;
  ownerId: string;
  tokenDigest: string;
  createdAt: number;
  expiresAt: number;
  revokedAt?: number;
  mfaVerified: boolean;
}
export interface SessionRepository {
  getByDigest(tokenDigest: string): Promise<OwnerSession | null>;
  revoke(sessionId: string, at: number): Promise<void>;
}
const encoder = new TextEncoder();
function toHex(bytes: Uint8Array): string {
  return Array.from(bytes, value => value.toString(16).padStart(2, "0")).join("");
}
export async function digestSessionToken(token: string): Promise<string> {
  if (typeof token !== "string" || token.length < 32 || token.length > 512) throw new Error("Session token length is invalid");
  const digest = await crypto.subtle.digest("SHA-256", encoder.encode(token));
  return toHex(new Uint8Array(digest));
}
export async function validateOwnerSession(
  token: string,
  repository: SessionRepository,
  now = Date.now(),
  requireMfa = true,
): Promise<OwnerSession> {
  if (!Number.isFinite(now)) throw new Error("Invalid validation timestamp");
  const digest = await digestSessionToken(token);
  const session = await repository.getByDigest(digest);
  if (!session) throw new Error("Unauthenticated");
  if (session.revokedAt !== undefined) throw new Error("Session has been revoked");
  if (
    !Number.isFinite(session.createdAt) ||
    !Number.isFinite(session.expiresAt) ||
    session.createdAt > now ||
    session.expiresAt <= session.createdAt
  ) throw new Error("Invalid owner session timestamps");
  if (session.expiresAt <= now) throw new Error("Session has expired");
  if (requireMfa && session.mfaVerified !== true) throw new Error("MFA verification required");
  if (typeof session.ownerId !== "string" || !session.ownerId.trim()) throw new Error("Invalid owner session");
  return session;
}
export async function revokeOwnerSession(
  session: OwnerSession,
  repository: SessionRepository,
  now = Date.now(),
): Promise<void> {
  if (session.revokedAt !== undefined) return;
  if (typeof session.id !== "string" || !session.id.trim()) throw new Error("Session id is required");
  if (!Number.isFinite(session.createdAt) || !Number.isFinite(now) || now < session.createdAt) {
    throw new Error("Invalid revocation timestamp");
  }
  await repository.revoke(session.id, now);
}
