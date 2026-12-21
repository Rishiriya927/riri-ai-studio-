import type { D1DatabaseLike } from "../../finance-ledger/src/d1-repository";
import type { OwnerSession, SessionRepository } from "./session";

interface SessionRow {
  id: string; owner_id: string; token_digest: string; created_at: number;
  expires_at: number; revoked_at: number | null; mfa_verified: number;
}
export class D1OwnerSessionRepository implements SessionRepository {
  constructor(private readonly db: D1DatabaseLike) {}
  async getByDigest(tokenDigest: string): Promise<OwnerSession | null> {
    if (typeof tokenDigest !== "string" || !/^[a-f0-9]{64}$/.test(tokenDigest)) {
      throw new Error("Invalid session token digest");
    }
    const row = await this.db.prepare(
      "SELECT id, owner_id, token_digest, created_at, expires_at, revoked_at, mfa_verified FROM owner_sessions WHERE token_digest = ? LIMIT 1"
    ).bind(tokenDigest).first<SessionRow>();
    if (!row) return null;
    return {
      id: row.id, ownerId: row.owner_id, tokenDigest: row.token_digest,
      createdAt: row.created_at, expiresAt: row.expires_at,
      ...(row.revoked_at === null ? {} : { revokedAt: row.revoked_at }),
      mfaVerified: row.mfa_verified === 1
    };
  }
  async revoke(sessionId: string, at: number): Promise<void> {
    if (typeof sessionId !== "string" || !sessionId.trim()) throw new Error("Session id is required");
    if (!Number.isFinite(at)) throw new Error("Invalid revocation timestamp");
    const result = await this.db.prepare(
      "UPDATE owner_sessions SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL"
    ).bind(at,sessionId).run();
    if (!result.success) throw new Error("Session revocation failed");
  }
}
