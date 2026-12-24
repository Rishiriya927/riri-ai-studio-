import type {
  AuthenticationAttemptContext,
  MfaChallenge,
  MfaVerificationResult,
  OwnerMfaVerifier,
} from "./authentication-contracts";
import { D1OwnerTotpSecretRepository, type OwnerTotpSecretRecord } from "./d1-owner-totp-secret-repository";
import { D1OwnerMfaChallengeRepository } from "./d1-owner-auth-repositories";
import { D1TotpCounterRepository } from "./d1-totp-counter-repository";
import { decryptTotpSecret } from "./totp-secret-vault";
import type { D1DatabaseLike } from "../../finance-ledger/src/d1-repository";

export interface OwnerTotpSecretReader {
  get(ownerId: string): Promise<OwnerTotpSecretRecord | null>;
}

export interface OwnerMfaChallengeStore {
  begin(ownerId: string, context: AuthenticationAttemptContext): Promise<MfaChallenge>;
  verifyTotpChallenge(
    ownerId: string,
    challengeId: string,
    attemptId: string,
    decryptedSecret: string,
    suppliedCode: string,
    counterRepository: D1TotpCounterRepository,
  ): Promise<boolean>;
}

/**
 * Connects encrypted TOTP-at-rest records, RFC 6238 verification, persistent
 * replay counters and one-time D1 challenges into the trusted OwnerMfaVerifier.
 * The AES-GCM key is injected from server-only runtime configuration.
 */
export class D1OwnerMfaVerifier implements OwnerMfaVerifier {
  private readonly secrets: OwnerTotpSecretReader;
  private readonly challenges: OwnerMfaChallengeStore;
  private readonly counters: D1TotpCounterRepository;

  constructor(
    db: D1DatabaseLike,
    private readonly encryptionKey: CryptoKey,
    dependencies: {
      secrets?: OwnerTotpSecretReader;
      challenges?: OwnerMfaChallengeStore;
      counters?: D1TotpCounterRepository;
    } = {},
  ) {
    this.secrets = dependencies.secrets ?? new D1OwnerTotpSecretRepository(db);
    this.challenges = dependencies.challenges ?? new D1OwnerMfaChallengeRepository(db);
    this.counters = dependencies.counters ?? new D1TotpCounterRepository(db);
    if (!encryptionKey || encryptionKey.type !== "secret" ||
        encryptionKey.algorithm.name !== "AES-GCM" ||
        !encryptionKey.usages.includes("decrypt")) {
      throw new Error("A server-side AES-GCM TOTP decryption key is required");
    }
  }

  async begin(ownerId: string, context: AuthenticationAttemptContext): Promise<MfaChallenge> {
    const record = await this.secrets.get(ownerId);
    if (!record || !record.mfaEnabled) {
      // Do not create a challenge for owners without an activated authenticator.
      throw new Error("Owner MFA is not enabled");
    }
    return this.challenges.begin(ownerId, context);
  }

  async verify(
    ownerId: string,
    challengeId: string,
    response: string,
    context: AuthenticationAttemptContext,
  ): Promise<MfaVerificationResult> {
    if (typeof ownerId !== "string" || !ownerId.trim() ||
        typeof challengeId !== "string" || !challengeId.trim() ||
        typeof response !== "string" || !/^\d{6}$/.test(response) ||
        !context || typeof context.attemptId !== "string" || !context.attemptId.trim()) {
      return { ok: false };
    }
    const record = await this.secrets.get(ownerId);
    if (!record || !record.mfaEnabled || record.ownerId !== ownerId) return { ok: false };

    // AES-GCM authenticates ownerId as AAD; swapped or tampered envelopes fail closed.
    const secret = await decryptTotpSecret(ownerId, record.encryptedSecret, this.encryptionKey);
    const accepted = await this.challenges.verifyTotpChallenge(
      ownerId,
      challengeId,
      context.attemptId,
      secret,
      response,
      this.counters,
    );
    return accepted ? { ok: true, ownerId, challengeId } : { ok: false };
  }
}
