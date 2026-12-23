# Owner Login and MFA Flow Design

## Status and scope

This is a design contract for the RiRi 6.0 Owner Authentication integration.
It does not implement login, verify a password or MFA code, provision secrets,
apply database migrations, or authorize a deployment.

The current session issuer and D1 repository are reusable primitives only.
The API Worker still uses its development bearer-token guard; this design must
not be treated as evidence that browser login is active.

## Trust boundaries

- The browser is an untrusted client. An owner ID, MFA status, role, or
  authentication result supplied by the browser is never proof of identity.
- Credential verification and MFA verification must run in trusted server-side
  code before a session is issued or marked MFA-verified.
- The D1 repository stores only a SHA-256 digest of the opaque session token.
  The raw token is returned once to the trusted transport layer and must never
  be logged or persisted in browser-readable storage.
- A session returned by the repository is not automatically authorized:
  expiry, revocation, owner identity, and MFA state must be validated on every
  protected request.

## Required server-side contracts

The eventual implementation should separate these operations:

1. verifyOwnerCredentials(input) — accepts a bounded credential input,
   verifies it against a server-managed credential record, and returns a
   trusted owner identity only on success.
2. beginMfaChallenge(ownerId, context) — creates or retrieves a short-lived,
   single-use challenge bound to the verified owner and a server-side
   authentication attempt.
3. verifyMfaChallenge(ownerId, challengeId, response, context) — validates
   the challenge server-side, enforces expiry and attempt limits, and returns
   a trusted verification result. Client-supplied mfaVerified is forbidden.
4. issueOwnerSession(ownerId, repository, now, ttl) — may be called only
   after the required credential and MFA policy has succeeded. The existing
   primitive intentionally creates sessions with mfaVerified: false; a
   future trusted server-side transition must be designed before MFA-protected
   sessions can be authorized.

Do not implement placeholder verifiers that always return success, accept a
client flag, or use a hard-coded credential.

## Request flow

1. Apply request size limits, origin checks, and rate limits before expensive
   credential work.
2. Verify owner credentials on the server. Return generic authentication
   failures to avoid revealing whether an owner account exists.
3. Start and verify a server-side MFA challenge. Bind it to the owner and
   attempt; expire it and prevent replay.
4. Only after trusted verification, create a session through the session
   issuer and persist the token digest.
5. Deliver the raw opaque token through the approved secure transport.
6. For each protected request, digest the presented token, load the matching
   session, and reject missing, malformed, expired, revoked, or insufficiently
   verified sessions.
7. Logout revokes the server-side session. Client cleanup alone is not logout.

## Browser transport decision required

Before implementing browser login, explicitly choose and test the transport:

- Prefer a Secure, HttpOnly, appropriately SameSite cookie for a same-site
  browser session.
- Define CSRF protection for state-changing requests, including origin
  validation and an appropriate CSRF token strategy.
- Define allowed origins and credentialed CORS behavior; do not use wildcard
  origins with credentials.
- Do not place session tokens in localStorage, sessionStorage, URLs, or
  application logs.
- If a non-cookie transport is selected, document its threat model and
  storage protections before coding.

## Operational controls

- Enforce per-account and per-source rate limits for credential and MFA
  attempts, with bounded lockout/backoff and an owner recovery procedure.
- Use short-lived, single-use MFA challenges and reject replay.
- Set an explicit session lifetime and define rotation, concurrent sessions,
  revocation, and recovery policies.
- Audit login success/failure, MFA success/failure, issuance, revocation, and
  suspicious activity without recording passwords, MFA responses, or raw
  session tokens.
- Keep owner credential and MFA secrets in approved server-side secret storage;
  never commit them or expose them to the browser.
- Test generic failure responses, malformed inputs, expiry boundaries,
  replay, rate limiting, CSRF, origin policy, and session revocation.

## Staging and rollout gates

1. Select and review credential storage and password-hashing parameters.
2. Select an MFA method and recovery policy.
3. Approve cookie/CSRF/origin policy and operational rate limits.
4. Provision an isolated staging environment separately.
5. Review and explicitly approve migration
   0004_security_ledger_constraints.sql against that staging database.
6. Add Worker route-guard tests and end-to-end staging tests.
7. Obtain explicit approval before any production integration, migration,
   deployment, secret change, or PR merge.

## Open decisions

- Credential source and password-hashing algorithm/parameters.
- MFA method (for example, TOTP or WebAuthn) and recovery process.
- Browser session transport, CSRF strategy, and allowed origins.
- Session lifetime, rotation, concurrent-session policy, and audit retention.
- Isolated staging database and migration approval.

Until these decisions and gates are satisfied, keep the development bearer-token
guard unchanged and do not connect the session repository to production.

## Approved decisions — 2026-12-23

The project owner selected the following implementation requirements:

- MFA method: authenticator-app TOTP (RFC 6238), using a six-digit code, encrypted secret storage, expiring challenges, attempt limits and replay prevention.
- Browser session transport: Secure, HttpOnly cookie; the raw session token must not be exposed to JavaScript or browser-readable storage.
- CSRF protection: state-changing cookie-authenticated requests must use a server-validated CSRF defence in addition to strict Origin/Referer validation. Credentialed CORS must allow only the configured exact application origin; wildcard origins are forbidden.
- Session cookie policy: host-only cookie (no Domain attribute), Path=/, Secure, HttpOnly, SameSite=Strict; use a short bounded session lifetime and revoke on logout.
- The cookie is only issued after server-side password and TOTP verification. No browser-provided owner ID, role, or MFA flag is trusted.

These decisions do not authorize secret provisioning, migrations, Cloudflare configuration changes, or deployment. The credential record/password-hashing scheme, recovery-code policy, CSRF token construction, and isolated staging configuration still require implementation and tests before the login flow can be enabled.
