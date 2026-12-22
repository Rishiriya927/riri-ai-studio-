/**
 * Server-side authentication contracts for RiRi 6.0.
 *
 * These interfaces describe trusted backend dependencies only. They do not
 * verify credentials or MFA and must never be implemented by browser input.
 * Implementations must be backed by approved server-side credential/MFA
 * storage and must enforce rate limits, expiry and replay protection.
 */

export interface OwnerCredentialInput {
  /** Secret supplied over the approved TLS transport; never log this value. */
  credential: string;
}

export interface AuthenticationAttemptContext {
  /** Server-generated correlation identifier, not a client-selected identity. */
  attemptId: string;
  /** Server-derived source/rate-limit key. Do not trust forwarded headers blindly. */
  sourceKey: string;
}

export type CredentialVerificationResult =
  | { ok: true; ownerId: string }
  | { ok: false };

export interface OwnerCredentialVerifier {
  /**
   * Verify the credential against server-managed owner records.
   * Failure must not disclose whether an owner account exists.
   */
  verify(
    input: OwnerCredentialInput,
    context: AuthenticationAttemptContext,
  ): Promise<CredentialVerificationResult>;
}

export interface MfaChallenge {
  id: string;
  ownerId: string;
  attemptId: string;
  expiresAt: number;
}

export type MfaVerificationResult =
  | { ok: true; ownerId: string; challengeId: string }
  | { ok: false };

export interface OwnerMfaVerifier {
  /** Create a short-lived, single-use challenge bound to this owner and attempt. */
  begin(
    ownerId: string,
    context: AuthenticationAttemptContext,
  ): Promise<MfaChallenge>;

  /**
   * Verify the response on the server. Implementations must enforce challenge
   * ownership, attempt binding, expiry, attempt limits and one-time use.
   */
  verify(
    ownerId: string,
    challengeId: string,
    response: string,
    context: AuthenticationAttemptContext,
  ): Promise<MfaVerificationResult>;
}

/**
 * Integration policy: issueOwnerSession may only be called after a successful
 * credential result and successful MFA result that match the same owner and
 * attempt. Never accept mfaVerified, ownerId or verification results from a
 * request body. No implementation in this module grants authentication.
 */
