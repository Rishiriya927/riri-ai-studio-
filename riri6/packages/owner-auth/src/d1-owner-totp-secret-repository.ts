import type { D1DatabaseLike } from "../../finance-ledger/src/d1-repository";

export interface OwnerTotpSecretRecord {
  ownerId: string;
  encryptedSecret: string;
  mfaEnabled: boolean;
}

/**
 * D1 persistence for encrypted TOTP envelopes.
 * Plaintext secrets and encryption keys never enter this repository.
 * Pending enrollment records remain disabled until a trusted server-side
 * TOTP challenge has been verified successfully.
 */
export class D1OwnerTotpSecretRepository {
  constructor(private readonly db: D1DatabaseLike) {}

  async get(ownerId: string): Promise<OwnerTotpSecretRecord | null> {
    this.assertOwnerId(ownerId);
    const row = await this.db.prepare(
      "SELECT owner_id, encrypted_secret, mfa_enabled FROM owner_totp_credentials WHERE owner_id = ? LIMIT 1"
    ).bind(ownerId.trim()).first<{ owner_id: string; encrypted_secret: string; mfa_enabled: number }>();
    if (!row) return null;
    if (row.owner_id !== ownerId.trim() || typeof row.encrypted_secret !== "string" ||
        !row.encrypted_secret.startsWith("v1.") || row.encrypted_secret.length > 1024 ||
        (row.mfa_enabled !== 0 && row.mfa_enabled !== 1)) {
      throw new Error("Invalid owner TOTP credential record");
    }
    return { ownerId: row.owner_id, encryptedSecret: row.encrypted_secret, mfaEnabled: row.mfa_enabled === 1 };
  }

  /**
   * Insert a pending encrypted secret without replacing an existing enrollment.
   * A conflict returns false; rotation/reset needs a separately authenticated flow.
   */
  async createPending(ownerId: string, encryptedSecret: string, now = Date.now()): Promise<boolean> {
    this.assertOwnerId(ownerId);
    if (typeof encryptedSecret !== "string" || !/^v1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(encryptedSecret) || encryptedSecret.length > 1024) {
      throw new Error("Invalid encrypted TOTP secret envelope");
    }
    if (!Number.isSafeInteger(now) || now < 0) throw new Error("Invalid TOTP credential timestamp");
    const result = await this.db.prepare(
      "INSERT INTO owner_totp_credentials (owner_id, encrypted_secret, last_used_counter, mfa_enabled, created_at, updated_at) VALUES (?, ?, -1, 0, ?, ?) ON CONFLICT(owner_id) DO NOTHING"
    ).bind(ownerId.trim(), encryptedSecret, now, now).run();
    if (!result.success) throw new Error("Owner TOTP credential creation failed");
    return (result.meta?.changes ?? 0) === 1;
  }

  /** Call only after the matching server-side enrollment challenge was consumed. */
  async enableAfterVerifiedEnrollment(ownerId: string, now = Date.now()): Promise<boolean> {
    this.assertOwnerId(ownerId);
    if (!Number.isSafeInteger(now) || now < 0) throw new Error("Invalid TOTP credential timestamp");
    const result = await this.db.prepare(
      "UPDATE owner_totp_credentials SET mfa_enabled = 1, updated_at = ? WHERE owner_id = ? AND mfa_enabled = 0 AND encrypted_secret <> ''"
    ).bind(now, ownerId.trim()).run();
    if (!result.success) throw new Error("Owner TOTP enrollment activation failed");
    return (result.meta?.changes ?? 0) === 1;
  }

  private assertOwnerId(ownerId: string): void {
    if (typeof ownerId !== "string" || !ownerId.trim() || ownerId.length > 128) {
      throw new Error("Invalid TOTP owner identifier");
    }
  }
}
