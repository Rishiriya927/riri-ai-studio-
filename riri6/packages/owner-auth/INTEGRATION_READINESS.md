# Owner Authentication and Approval Integration Readiness

## Current implementation status

The API Worker no longer accepts the legacy `OWNER_API_TOKEN` bearer-token
authentication bypass. Protected API requests use a server-validated owner
session cookie, exact configured browser-origin and CSRF checks, an MFA-verified
session, persisted D1 permission grants, and deny-by-default route/method
authorization.

The Worker includes owner credential challenge and completion routes, RFC 6238
TOTP enrollment and verification dependencies, encrypted TOTP secret handling,
session issuance and revocation, and audit events attributed to the verified
owner ID. These are code-level integrations; runtime readiness still depends
on the isolated environment bindings, database schema, owner credentials, and
staging end-to-end verification.

## Approval execution boundary

The approval-policy package provides an atomic D1 single-use approval
consumption primitive and an `executeApprovedAction` wrapper. It binds the
approval ID, action kind, target, canonical request fingerprint, expiry,
consumption state, budget, currency, and verified executor identity. The
authorization audit is part of the same D1 batch as the conditional consume;
the protected executor is not called unless both statements succeed. Execution
success or failure is recorded under the verified owner ID.

The API Worker now has a concrete protected ElevenLabs speech path:

- `POST /api/audio-generation/approvals` loads the saved project voice,
  constructs the exact speech request server-side, calculates a configured
  conservative estimate, and atomically persists the pending approval and
  request audit.
- The existing MFA-protected approval decision route records the decision.
- `POST /api/audio-generation/execute` accepts only the approval ID, loads
  the authoritative D1 record, requires the same verified owner who approved
  it, rechecks the voice, expiry, budget, currency, cost estimate, and canonical
  fingerprint, then consumes the approval immediately before calling ElevenLabs.
- Generated MP3 output is written to private R2 storage and registered as a
  private media asset. Authorization and execution outcomes are audited.
- There is no provider fallback. The legacy
  `POST /api/audio-generation/approvals/consume` endpoint remains disabled;
  client-supplied approval metadata is never trusted.

The provider path requires the server-side `ELEVENLABS_API_KEY` secret and
owner-configured `ELEVENLABS_COST_PER_1000_CHARS_MINOR` plus
`ELEVENLABS_BILLING_CURRENCY` settings. The configured rate is an estimate,
not a provider-issued quote; it must be set conservatively for the actual
ElevenLabs account and billing currency. No live provider request is made by CI.

## Remaining verification before Step 6 can be marked complete

1. Pass the latest branch CI checks, including typecheck, validation, all unit
   and Worker integration tests, and the staging Worker build dry-run.
2. Complete the positive and negative runtime checks for login credentials,
   TOTP enrollment and verification, encrypted secret storage, challenge
   expiry, attempt limits, replay prevention, session issuance, cookie
   attributes, expiry, revocation, Origin/Referer, CSRF, and revoked sessions.
3. Verify deny-by-default permissions on every protected route and method,
   including privilege-escalation attempts.
4. Verify the new approved ElevenLabs execution path in an isolated staging
   environment using the actual configured secret and cost settings. Confirm
   one-time execution, replay denial, mismatch/expiry/budget rejection,
   verified-owner binding, private media persistence, and audit outcomes.
5. Migration `0013_approval_execution_gate.sql` must be applied only to the
   dedicated RiRi 6.0 staging database after separate explicit owner approval.
   It has not been applied by this development work.
6. Do not declare runtime Step 6 complete until staging verification succeeds.
   Keep provider calls unavailable where required configuration or schema is
   missing.

## Operational boundaries

- Migrations may be added as code and tested, but must not be applied to any
  database without separate explicit approval.
- No deployment, production writes, secrets or permission changes, spending,
  destructive actions, or merge are authorized by this development work.
- RiRi 5.0 resources remain isolated from RiRi 6.0 development.
