# Owner Authentication Integration Readiness

## Status

The Owner Authentication package currently provides session-token digesting,
session validation, and D1-backed session lookup/revocation primitives.
These primitives are not, by themselves, a complete login system.

The API Worker currently authorizes API requests with the development
`OWNER_API_TOKEN` bearer-token guard. The D1 session repository is not wired
into that request-authentication path.

## Implemented foundations

- SHA-256 digest generation for session tokens.
- Session lookup by a validated 64-character lowercase hexadecimal digest.
- Session expiry, revocation, timestamp, owner identifier, and MFA-state checks.
- Conditional D1 revocation update.
- Unit-level tests for malformed digest and revocation inputs.

## Required before login integration

1. **Credential verification:** define and implement a server-side owner
   credential verifier. Never accept a client-provided owner ID as proof.
2. **MFA verification:** implement a trusted server-side MFA challenge and
   verification flow. Do not set `mfaVerified` from an untrusted request body.
3. **Session issuance:** add cryptographically secure token generation,
   persist only its SHA-256 digest, and return the raw token only through the
   selected secure transport.
4. **Transport protections:** decide cookie attributes (HttpOnly, Secure,
   SameSite), CSRF protection, origin policy, and logout semantics before
   enabling browser-based cookie sessions.
5. **Database readiness:** review and explicitly approve migration
   `0004_security_ledger_constraints.sql` against an isolated staging D1
   database. Do not apply it to an existing or production database as part of
   this integration task.
6. **Runtime integration:** add Worker authentication tests covering missing,
   invalid, expired, revoked, and non-MFA sessions before replacing the
   development bearer-token guard.
7. **Operational controls:** define session lifetime, rotation, concurrent
   session policy, audit events, and recovery behavior.

## Safe integration sequence

1. Implement and test credential/MFA verification contracts without connecting
   a live database.
2. Implement session issuance and repository tests using mocks.
3. Provision and approve an isolated staging environment separately.
4. Review and apply the required migration only after explicit approval.
5. Integrate the Worker route guard and run end-to-end staging tests.
6. Keep production deployment and any RiRi 5.0 resource changes out of this
   development PR.

## Explicit non-goals

This document does not authorize migrations, resource provisioning, secret
changes, production authentication changes, deployment, or PR merge.
