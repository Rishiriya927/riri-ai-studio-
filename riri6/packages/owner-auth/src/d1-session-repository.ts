import type { D1DatabaseLike } from "../../finance-ledger/src/d1-repository";
import type { OwnerSession, SessionRepository } from "./session";
import type { SessionCreationRepository } from "./session-issuer";

interface SessionRow {
  id: string; owner_id: string; token_digest: string; created_at: number;
  expires_at: number; revoked_at: number | null; mfa_verified: number;
}

function mapSessionRow(row: SessionRow, expectedDigest: string): OwnerSession {
  if (
    !row ||
    typeof row.id !== "string" || !row.id.trim() ||
    typeof row.owner_id !== "string" || !row.owner_id.trim() ||
    typeof row.token_digest !== "string" || !/^[a-f0-9]{64}$/.test(row.token_digest) ||
    row.token_digest !== expectedDigest ||
    !Number.isFinite(row.created_at) || row.created_at < 0 ||
    !Number.isFinite(row.expires_at) || row.expires_at <= row.created_at ||
    !(row.revoked_at === null || (Number.isFinite(row.revoked_at) && row.revoked_at >= row.created_at)) ||
    !(row.mfa_verified === 0 || row.mfa_verified === 1)
  ) {
    throw new Error("Invalid owner session record");
  }
  return {
    id: row.id,
    ownerId: row.owner_id,
    tokenDigest: row.token_digest,
    createdAt: row.created_at,
    expiresAt: row.expires_at,
    ...(row.revoked_at === null ? {} : { revokedAt: row.revoked_at }),
    mfaVerified: row.mfa_verified === 1,
  };
}

export class D1OwnerSessionRepository implements SessionRepository, SessionCreationRepository {
  constructor(private readonly db: D1DatabaseLike) {}

  async create(session: OwnerSession): Promise<void> {
    if (!session || typeof session !== "object") throw new Error("Owner session is required");
    if (typeof session.id !== "string" || !session.id.trim()) throw new Error("Session id is required");
    if (typeof session.ownerId !== "string" || !session.ownerId.trim()) throw new Error("Owner id is required");
    if (typeof session.tokenDigest !== "string" || !/^[a-f0-9]{64}$/.test(session.tokenDigest)) {
      throw new Error("Invalid session token digest");
    }
    if (!Number.isFinite(session.createdAt) || !Number.isFinite(session.expiresAt) ||
        session.createdAt < 0 || session.expiresAt <= session.createdAt) {
      throw new Error("Invalid owner session timestamps");
    }
    if (session.revokedAt !== undefined || typeof session.mfaVerified !== "boolean") {
      throw new Error("Invalid new owner session state");
    }
    const result = await this.db.prepare(
      "INSERT INTO owner_sessions (id, owner_id, token_digest, created_at, expires_at, revoked_at, mfa_verified) VALUES (?, ?, ?, ?, ?, NULL, ?)"
    ).bind(session.id, session.ownerId.trim(), session.tokenDigest, session.createdAt, session.expiresAt, session.mfaVerified ? 1 : 0).run();
    if (!result.success || (result.meta?.changes ?? 0) !== 1) {
      throw new Error("Owner session creation failed");
    }
  }

  async getByDigest(tokenDigest: string): Promise<OwnerSession | null> {
    if (typeof tokenDigest !== "string" || !/^[a-f0-9]{64}$/.test(tokenDigest)) {
      throw new Error("Invalid session token digest");
    }
    const row = await this.db.prepare(
      "SELECT id, owner_id, token_digest, created_at, expires_at, revoked_at, mfa_verified FROM owner_sessions WHERE token_digest = ? LIMIT 1"
    ).bind(tokenDigest).first<SessionRow>();
    if (!row) return null;
    return mapSessionRow(row, tokenDigest);
  }

  async revoke(sessionId: string, at: number): Promise<void> {
    if (typeof sessionId !== "string" || !sessionId.trim()) throw new Error("Session id is required");
    if (!Number.isFinite(at) || at < 0) throw new Error("Invalid revocation timestamp");
    const result = await this.db.prepare(
      "UPDATE owner_sessions SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL"
    ).bind(at, sessionId).run();
    if (!result.success) throw new Error("Session revocation failed");
  }
}
