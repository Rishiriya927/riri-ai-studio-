# RiRi 6.0 Step 6 — Owner Approval and Security Permissions

Date: 2026-12-23
Branch: riri-6.0-development
Status: IN PROGRESS — owner authentication, TOTP MFA, route authorization and execution-bound approvals are mandatory. Full granular role administration may remain deferred.

## Latest automated verification

- GitHub Actions run `51377778260` for commit `8f93f073da3fa1b338a6caaa45ce8ff1f7cf5762` completed successfully on 2026-12-23.
- The workflow's typecheck, validation, and automated test step passed, including the D1 write-failure regression test.
- The staging Worker bundle dry-run passed.
- The staging deployment step was skipped (manual dispatch only); no staging or production deployment occurred.
- This CI result validates the current automated suite and build only. It does not satisfy the isolated staging end-to-end authentication or approval-enforcement acceptance criteria below.

## Roadmap objective

Implement owner approval and security permissions so agents can perform bounded internal work autonomously but cannot perform protected actions without an authenticated, action-scoped owner decision.

## Existing implementation verified in source

- `packages/security/src/approval-policy.ts` classifies spending, publishing, outreach, finance, permission changes, and production deployments as requiring owner approval.
- `packages/approval-policy/src/index.ts` checks protected action kinds, external side effects, and budget overruns; it validates basic decision-record fields.
- `POST /api/approvals`, `GET /api/approvals`, and `POST /api/approvals/:id/decision` exist in the API Worker.
- Approval requests and decisions are written to `audit_logs`; decisions use a conditional update from pending to a terminal state.
- Owner session primitives exist: token digesting, D1 session lookup/revocation, and session issuance. Session issuance creates an unverified-MFA session and is only a primitive.
- PBKDF2-SHA256 owner credential hash generation and D1 verification primitives exist (minimum 310,000 iterations). A persistent per-source login throttle is now implemented: SHA-256 source-key digest, 10 attempts per 15-minute window, and fail-closed behavior. It requires migration `0011_owner_login_rate_limits.sql`; migration application and API route integration remain pending.
- D1 MFA challenge primitives create owner/attempt-bound challenges with a five-minute default expiry, bounded attempts, and one-time consumption. An orchestration method verifies RFC 6238 and consumes the replay counter before consuming the challenge.
- D1 TOTP counter persistence uses a conditional update so an enabled owner can consume only a strictly newer counter.
- AES-256-GCM TOTP secret envelope encryption exists with random IVs and owner-bound authenticated data. The secret vault is not yet wired to the D1 credential table or enrollment/login routes.
- Migrations `0009_owner_totp_replay_protection.sql`, `0010_owner_credentials_mfa_challenges.sql`, and `0011_owner_login_rate_limits.sql` have been applied to the isolated D1 database `riri6-staging-business-db` (ID `a562212b-0b2e-4dea-94df-1f6f6133007d`). A direct `sqlite_master` query confirmed `owner_totp_credentials`, `owner_credentials`, `owner_mfa_challenges`, and `owner_auth_attempt_limits`. No owner credential or MFA secret has been seeded.
- `AUTONOMY_POLICY.md` documents safe internal work and protected actions.


## Staging environment check (2026-12-23)

- The isolated D1 database `riri6-staging-business-db` has the Step 6 tables from migrations 0009–0011; schema presence was verified with a read-only `sqlite_master` query after applying the DDL.
- The currently observed deployed preview Worker is `riri6-api-preview` and exposes the D1 binding name `RIRI6_DB`. The repository's staging configuration instead defines Worker `riri-ai-business-os-6-staging` with binding `RIRI_DB`. Treat these as different configurations until an explicit staging deployment is performed and verified; do not silently change or repurpose the existing preview Worker.
- No owner credential hash, TOTP secret, bootstrap secret, or encryption key has been provisioned. Login and MFA cannot be enabled until the secure enrollment/bootstrap design is implemented and the owner provisions the required secrets through Cloudflare's secret manager.
- Applying migrations did not deploy or modify a Worker and did not touch production resources.

## Security gaps that block Step 6 acceptance

1. **Owner session integration is partial:** API Worker now uses the shared `__Host-riri_owner_session` cookie parser, validates the persisted D1 session with MFA required, and applies exact configured-origin plus double-submit CSRF checks to cookie-authenticated requests. Credentialed CORS is limited to the configured allowlisted origin. A legacy `OWNER_API_TOKEN` bearer fallback remains temporarily, and no integrated login/enrollment route issues or sets the cookie yet. Remove the fallback only after credential login and MFA are integrated and tested.
2. **Audit actor integration is partial:** API Worker write paths now use the principal returned by authentication for audit actor IDs and uploader attribution. Verified session requests are attributed to the session owner ID; the temporary legacy bearer fallback still maps to `owner-token` until credential login/MFA is integrated and the fallback is removed.
3. **No integrated credential login:** PBKDF2, persistent source throttling, and challenge repositories are backend primitives only. Worker login, enrollment, MFA verification, and session issuance after MFA are not wired. Apply migration 0011 in isolated staging before enabling the new limiter in a deployed Worker. Do not trust owner IDs or privilege flags supplied by browser requests. Authenticator-app TOTP is mandatory: RFC 6238, encrypted-at-rest secrets, expiring single-use challenges, attempt limits and replay prevention.
4. **Approval is not yet execution-bound:** the approval endpoints record decisions, but there is no demonstrated dispatcher gate that consumes a valid, unexpired, exact-action approval immediately before executing a protected action.
5. **No complete granular role/permission enforcement:** defer full owner/admin/agent/read-only role administration. The MVP still requires deny-by-default checks on critical owner APIs and must not grant agents owner privileges.
6. **Sensitive routes still need a route-by-route authorization audit:** verify that audit logs, media, client/channel data, provider operations, task endpoints, and approval routes all require the correct authenticated principal and permission.
7. **No end-to-end security evidence:** unit tests and mocked D1 tests do not prove deployed Worker authentication, approval enforcement, or audit attribution.

## Required implementation sequence

1. Define a server-trusted principal contract and explicit permission matrix. Deny by default.
2. Integrate minimal owner credential verification, secure session issuance/validation, expiry, revocation, and logout. Never accept identity or privilege status from request JSON. Implement RFC 6238 TOTP enrollment and verification with encrypted secret storage, challenge expiry, attempt limits and replay prevention.
3. Replace hard-coded audit actor values with the verified principal ID.
4. Add action-scoped approval records: exact action, target/resource, canonical request fingerprint, budget/currency where applicable, expiry, requester, approver, decision, and consumed timestamp.
5. Add a server-side execution gate that fails closed and atomically consumes approval before any protected side effect. A rejected, expired, mismatched, replayed, or already-consumed approval must block execution.
6. Enforce minimum deny-by-default authorization on critical owner routes and protected actions; add negative tests for unauthenticated access, agent privilege escalation and cross-project access. Defer granular role administration.
7. Add security tests for unauthenticated, invalid, expired, revoked, non-MFA, wrong-role, replay, expiry, target mismatch, budget overrun, and audit attribution cases.
8. Run typecheck, validation, unit tests, staging dry-run, then isolated staging end-to-end tests after the owner explicitly configures secrets. No production deployment.

## Acceptance criteria

Step 6 is complete only when all of the following are evidenced:

- Authenticated owner identity comes from server-verified credentials and a valid session, not request fields or a shared development token.
- RFC 6238 TOTP is verified server-side; encrypted secret storage, challenge expiry, attempt limits and replay prevention are tested. No browser-supplied MFA claim is trusted.
- Critical owner routes and protected actions enforce minimum least-privilege checks; unknown actions fail closed. Full role matrix is deferred.
- All protected actions are blocked until a valid owner approval is recorded for that exact action and target.
- Approval is single-use, time-limited, budget-bounded where relevant, and replay-resistant.
- Audit entries identify the verified actor and capture request, decision, and execution outcome.
- Automated negative and positive tests pass, followed by isolated staging verification.
- RiRi 5.0, production Worker, production D1/R2, and `main` remain untouched.

## Deferred from current MVP

- Recovery-code management (unless separately approved and fully tested).
- Full granular role administration and role-management UI.
- Live dashboard, queue-depth/latency analytics and advanced operational alerting.

These items remain in the later-phase backlog and are not deleted from the product vision. The implementation requires owner credential login, RFC 6238 TOTP, secure session handling, deny-by-default protection for all protected APIs, action-scoped single-use approval, audit logging, and end-to-end tests.

## Safety boundary

This document is a development assessment and acceptance contract. It does not authorize production changes, secret changes, destructive migrations, staging deployment, or PR merge. Keep all implementation on `riri-6.0-development`.
