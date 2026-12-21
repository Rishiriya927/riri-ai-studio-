import type {
  AuthenticationAttemptContext,
  OwnerCredentialVerifier,
  OwnerMfaVerifier,
} from "../../packages/owner-auth/src/authentication-contracts";

const context: AuthenticationAttemptContext = {
  attemptId: "server-attempt",
  sourceKey: "server-derived-source",
};

const credentials: OwnerCredentialVerifier = {
  async verify(input, attempt) {
    if (!input.credential || !attempt.attemptId) return { ok: false };
    return { ok: true, ownerId: "verified-owner" };
  },
};

const mfa: OwnerMfaVerifier = {
  async begin(ownerId, attempt) {
    return {
      id: "challenge-id",
      ownerId,
      attemptId: attempt.attemptId,
      expiresAt: 10_000,
    };
  },
  async verify(ownerId, challengeId, response, attempt) {
    if (!ownerId || !challengeId || !response || !attempt.attemptId) {
      return { ok: false };
    }
    return { ok: true, ownerId, challengeId };
  },
};

void context;
void credentials;
void mfa;

// The contracts require async server-side implementations and typed results.
const syncCredentials: OwnerCredentialVerifier = {
  // @ts-expect-error a synchronous credential verifier is not compliant
  verify() { return { ok: true, ownerId: "owner" }; },
};

const invalidMfa: OwnerMfaVerifier = {
  async begin() { return { id: "x", ownerId: "o", attemptId: "a", expiresAt: 1 }; },
  // @ts-expect-error MFA verification must return the trusted result union
  async verify() { return { ok: true, ownerId: "o", challengeId: "x", mfaVerified: true }; },
};

void syncCredentials;
void invalidMfa;
