import type { D1DatabaseLike } from "../../finance-ledger/src/d1-repository";
import type { TotpCounterRepository } from "./totp";

/**
 * Atomically claims a TOTP time-step for an enabled owner.
 * The encrypted secret is intentionally not read or written by this adapter.
 * Requires migration 0009 on the isolated RiRi 6.0 database.
 */
export class D1TotpCounterRepository implements TotpCounterRepository {
  constructor(private readonly db: D1DatabaseLike) {}

  async consumeCounter(ownerId: string, counter: number): Promise<boolean> {
    if (typeof ownerId !== "string" || !ownerId.trim() || ownerId.length > 128) {
      throw new Error("Invalid TOTP owner identifier");
    }
    if (!Number.isSafeInteger(counter) || counter < 0) {
      throw new Error("Invalid TOTP counter");
    }
    const result = await this.db.prepare(
      "UPDATE owner_totp_credentials SET last_used_counter = ?, updated_at = ? WHERE owner_id = ? AND mfa_enabled = 1 AND last_used_counter < ?"
    ).bind(counter, Date.now(), ownerId.trim(), counter).run();
    if (!result.success) throw new Error("TOTP replay counter update failed");
    return (result.meta?.changes ?? 0) === 1;
  }
}

/**
 * Enrollment-only replay counter. Pending secrets are not yet MFA-enabled, so
 * enrollment must claim a counter while mfa_enabled=0. Login continues to use
 * D1TotpCounterRepository, which strictly requires mfa_enabled=1.
 */
export class D1TotpEnrollmentCounterRepository implements TotpCounterRepository {
  constructor(private readonly db: D1DatabaseLike) {}

  async consumeCounter(ownerId: string, counter: number): Promise<boolean> {
    if (typeof ownerId !== "string" || !ownerId.trim() || ownerId.length > 128) throw new Error("Invalid TOTP owner identifier");
    if (!Number.isSafeInteger(counter) || counter < 0) throw new Error("Invalid TOTP counter");
    const result = await this.db.prepare(
      "UPDATE owner_totp_credentials SET last_used_counter = ?, updated_at = ? WHERE owner_id = ? AND mfa_enabled = 0 AND last_used_counter < ?"
    ).bind(counter, Date.now(), ownerId.trim(), counter).run();
    if (!result.success) throw new Error("TOTP enrollment replay counter update failed");
    return (result.meta?.changes ?? 0) === 1;
  }
}
