# Owner Authentication and Approval Integration Readiness

## Current implementation status

The API Worker is no longer using the legacy `OWNER_API_TOKEN` bearer-token
guard. Its current protected API path uses a server-validated owner session
cookie, checks the configured browser origin and CSRF protections, confirms
the session's MFA state, loads permission grants from D1, and denies unknown
route/method combinations by default.

The Worker includes owner credential challenge and completion routes, TOTP
enrollment and verification dependencies, encrypted TOTP secret handling,
session issuance/revocation, and audit events using the verified owner ID.
These are code-level integrations; runtime readiness still depends on the
required isolated environment bindings, database schema, and end-to-end
verification.

## Approval execution boundary

The approval-policy package provides an atomic D1 approval-consumption
primitive and an `executeApprovedAction` wrapper. The wrapper consumes the
approval before invoking its executor and records execution outcomes.

**Important: the Worker has not yet integrated this wrapper into a real
provider-side-effect path.** The route
`POST /api/audio-generation/approvals/consume` deliberately returns HTTP 503
with `server_side_approval_record_required`. Audio preflight reports
`canGenerate: false` and `execution: not_connected`. This fail-closed
behavior must remain until the Worker can load the authoritative approval
record, bind action/target/fingerprint/expiry/budget, consume it atomically,
and invoke the protected provider operation in one trusted server-side path.

## Remaining verification before Step 6 can be marked complete

1. Pass the current branch CI checks, including typecheck, tests, and the
   staging Worker build dry-run.
2. Verify login credential checks, RFC 6238 TOTP enrollment and verification,
   encrypted secret storage, challenge expiry, attempt limits, and replay
   prevention with positive and negative tests.
3. Verify session issuance, cookie attributes, expiry, revocation, exact
   Origin/Referer handling, CSRF checks, and rejection of invalid or revoked
   sessions.
4. Verify deny-by-default permissions on every protected route and method,
   including privilege-escalation negative tests.
5. Integrate the approval execution gate only into a trusted server-side
   executor. Verify atomic one-time consumption and action, target,
   fingerprint, expiry, budget, and verified-owner binding; test audit outcomes
   and ensure no executor call occurs on any authorization failure.
6. Keep provider execution disabled until those tests pass. Do not treat
   client-supplied approval metadata as authority.

## Operational boundaries

- Migrations may be added as code and tested, but must not be applied to any
  database without separate explicit approval.
- No deployment, production writes, secrets or permission changes, spending,
  destructive actions, or merge are authorized by this development work.
- RiRi 5.0 resources remain isolated from RiRi 6.0 development.
