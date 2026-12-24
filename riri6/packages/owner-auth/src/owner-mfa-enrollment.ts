import type {
  AuthenticationAttemptContext,
  OwnerCredentialInput,
  OwnerCredentialVerifier,
} from "./authentication-contracts";
import type { OwnerTotpSecretRecord } from "./d1-owner-totp-secret-repository";
import { generateTotpSecret, createTotpProvisioningUri, type TotpCounterRepository } from "./totp";
import { encryptTotpSecret, decryptTotpSecret } from "./totp-secret-vault";

export interface OwnerMfaEnrollmentSecretStore {
  get(ownerId: string): Promise<OwnerTotpSecretRecord | null>;
  createPending(ownerId: string, encryptedSecret: string): Promise<boolean>;
  enableAfterVerifiedEnrollment(ownerId: string): Promise<boolean>;
}

export interface OwnerMfaEnrollmentChallengeStore {
  begin(ownerId: string, context: AuthenticationAttemptContext): Promise<{
    id: string; ownerId: string; attemptId: string; expiresAt: number;
  }>;
  verifyTotpChallenge(
    ownerId: string,
    challengeId: string,
    attemptId: string,
    decryptedSecret: string,
    suppliedCode: string,
    counters: TotpCounterRepository,
  ): Promise<boolean>;
}

export interface OwnerMfaEnrollmentDependencies {
  credentials: OwnerCredentialVerifier;
  secrets: OwnerMfaEnrollmentSecretStore;
  challenges: OwnerMfaEnrollmentChallengeStore;
  counters: TotpCounterRepository;
  encryptionKey: CryptoKey;
  generateSecret?: () => string;
  encryptSecret?: (ownerId: string, secret: string, key: CryptoKey) => Promise<string>;
  decryptSecret?: (ownerId: string, envelope: string, key: CryptoKey) => Promise<string>;
  provisioningUri?: (secret: string, account: string) => string;
}

export interface OwnerMfaEnrollmentStart {
  attemptId: string;
  challengeId: string;
  expiresAt: number;
  secret: string;
  provisioningUri: string;
}

function validContext(context: Omit<AuthenticationAttemptContext, "attemptId">): boolean {
  return Boolean(context && typeof context.sourceKey === "string" &&
    context.sourceKey.trim() && context.sourceKey.length <= 256);
}

/**
 * Start initial MFA enrollment after verifying the owner credential.
 * The plaintext secret is returned once; only its AES-GCM envelope is persisted.
 * Existing pending/enabled records are never overwritten.
 */
export async function beginOwnerMfaEnrollment(
  input: OwnerCredentialInput,
  context: Omit<AuthenticationAttemptContext, "attemptId">,
  dependencies: OwnerMfaEnrollmentDependencies,
): Promise<OwnerMfaEnrollmentStart | null> {
  if (!input || typeof input.credential !== "string" ||
      input.credential.length < 12 || input.credential.length > 1024 ||
      !validContext(context)) return null;

  const attemptId = crypto.randomUUID();
  const attemptContext = { attemptId, sourceKey: context.sourceKey };
  const verified = await dependencies.credentials.verify(input, attemptContext);
  if (!verified.ok || !verified.ownerId?.trim()) return null;

  const existing = await dependencies.secrets.get(verified.ownerId);
  if (existing) return null;

  const secret = (dependencies.generateSecret ?? generateTotpSecret)();
  const encrypted = await (dependencies.encryptSecret ?? encryptTotpSecret)(
    verified.ownerId, secret, dependencies.encryptionKey,
  );
  const challenge = await dependencies.challenges.begin(verified.ownerId, attemptContext);
  if (challenge.ownerId !== verified.ownerId || challenge.attemptId !== attemptId ||
      !challenge.id || !Number.isSafeInteger(challenge.expiresAt) ||
      challenge.expiresAt <= Date.now()) {
    throw new Error("MFA enrollment challenge binding is invalid");
  }

  if (!await dependencies.secrets.createPending(verified.ownerId, encrypted)) return null;
  const uri = (dependencies.provisioningUri ?? createTotpProvisioningUri)(
    secret, "RiRi Owner",
  );
  return {
    attemptId,
    challengeId: challenge.id,
    expiresAt: challenge.expiresAt,
    secret,
    provisioningUri: uri,
  };
}

/**
 * Complete enrollment only after re-verifying the credential and consuming the
 * owner/attempt-bound RFC 6238 challenge with its persistent replay counter.
 */
export async function completeOwnerMfaEnrollment(
  input: { credential: string; attemptId: string; challengeId: string; code: string },
  context: Omit<AuthenticationAttemptContext, "attemptId">,
  dependencies: OwnerMfaEnrollmentDependencies,
): Promise<boolean> {
  if (!input || typeof input.credential !== "string" ||
      input.credential.length < 12 || input.credential.length > 1024 ||
      typeof input.attemptId !== "string" || !/^[0-9a-f-]{36}$/i.test(input.attemptId) ||
      typeof input.challengeId !== "string" || !/^[0-9a-f-]{36}$/i.test(input.challengeId) ||
      typeof input.code !== "string" || !/^\d{6}$/.test(input.code) ||
      !validContext(context)) return false;

  const attemptContext = { attemptId: input.attemptId, sourceKey: context.sourceKey };
  const verified = await dependencies.credentials.verify(
    { credential: input.credential }, attemptContext,
  );
  if (!verified.ok || !verified.ownerId?.trim()) return false;

  const record = await dependencies.secrets.get(verified.ownerId);
  if (!record || record.ownerId !== verified.ownerId || record.mfaEnabled) return false;
  const secret = await (dependencies.decryptSecret ?? decryptTotpSecret)(
    verified.ownerId, record.encryptedSecret, dependencies.encryptionKey,
  );
  const accepted = await dependencies.challenges.verifyTotpChallenge(
    verified.ownerId, input.challengeId, input.attemptId,
    secret, input.code, dependencies.counters,
  );
  if (!accepted) return false;
  return dependencies.secrets.enableAfterVerifiedEnrollment(verified.ownerId);
}
