# RiRi 6.0 Step 6 — Owner Approval and Security Permissions

Date: 2026-12-25
Branch: riri-6.0-development
Status: IN PROGRESS — source implementation and automated CI are substantially present; isolated staging end-to-end acceptance and owner-controlled credential provisioning are not yet evidenced.

## Latest verified repository state

- Branch HEAD at this assessment: `b5171010e66581613ceeb5fb21a42a8afcb6c7c3`.
- GitHub Actions workflow run #519: `51738835486` completed successfully for this HEAD.
- Typecheck, validation, and unit tests passed; 223/223 unit tests passed.
- Staging Worker build dry-run passed.
- Staging deployment step was skipped. No deployment was performed as part of this verification.
- This CI result is automated repository/build evidence, not proof of a deployed end-to-end security flow.

## Current source implementation verified

The following items were inspected in the current `riri-6.0-development` source:

1. **Owner credential login and MFA integration**
   - API Worker exposes MFA enrollment start/complete and owner login challenge/complete routes.
   - Login completion calls the verified owner login flow and issues session and CSRF cookies only after successful credential and TOTP verification.
   - Login and enrollment requests enforce configured origin, JSON content type, and trusted request-source requirements.
   - Login throttling and bounded, expiring, owner/attempt-bound MFA challenges are implemented in D1-backed repositories.

2. **TOTP and secret protection**
   - RFC 6238 TOTP verification and one-time counter consumption are implemented.
   - TOTP secrets use AES-256-GCM envelope encryption with random IVs and owner-bound authenticated data.
   - Enrollment tests cover encrypted pending-secret storage, owner/challenge binding, invalid codes, and replay rejection.

3. **Session and browser request security**
   - API requests derive the principal from a persisted server-side session; session validation requires MFA.
   - Session cookie uses Secure, HttpOnly, and SameSite=Strict.
   - Browser requests enforce the configured exact Origin/Referer and double-submit CSRF checks.
   - Logout revokes the persisted session and clears cookies.

4. **Authorization**
   - API Worker uses a server-side route/method permission map.
   - Unknown routes and unsupported method combinations are denied by default.
   - Persisted permission grants are loaded for the verified owner. Missing grants or grant-loading failures fail closed.
   - Current API Worker source contains no `OWNER_API_TOKEN` bearer fallback. Integration tests reject legacy bearer-token access.

5. **Approval execution gate**
   - The execution gate atomically binds approval ID, action kind, target, canonical request fingerprint, expiry, and applicable budget/currency.
   - Authorization and audit persistence are committed together; execution is invoked only after successful consumption.
   - Execution success/failure outcomes are recorded against the verified executor identity.
   - The ElevenLabs speech path checks request scope, current cost estimate, voice selection, target, and fingerprint before invoking the protected executor.

6. **Automated security tests**
   - API integration tests cover missing sessions, legacy bearer rejection, Origin/CSRF enforcement, missing permissions, unknown routes/methods, login/enrollment fail-closed behavior, and protected speech execution.
   - TOTP and enrollment tests cover RFC 6238 vectors, encrypted-secret behavior, challenge binding, expiry/attempt handling, and replay prevention.
   - Approval execution tests cover exact scope, budget/currency, expiry, replay, audit failure, and executor ordering.

## Remaining acceptance blockers

Step 6 is **not yet certified complete**. The following evidence is still required:

1. **Isolated staging end-to-end verification:** demonstrate the real configured staging Worker flow from owner credential challenge through TOTP verification, session issuance, a permitted API call, a denied API call, logout/revocation, and an approved protected execution. Mocked D1 tests and a build dry-run do not replace this.
2. **Owner-controlled secret readiness:** verify through the owner-controlled setup process that the credential verifier, TOTP encryption key, and required environment bindings are provisioned for the intended isolated staging configuration. Do not expose secret values in logs or this document.
3. **Staging configuration identity:** the earlier assessment recorded different preview and staging Worker/binding names. Reconfirm the intended isolated staging Worker and D1 binding before any staging action. Do not repurpose the preview Worker.
4. **Full route/actor audit:** complete a route-by-route review of every protected API path and confirm audit actor attribution always comes from the verified principal. Existing tests cover important paths but do not alone prove every route.
5. **Fresh final verification after any further code/config change:** rerun typecheck, validation, unit tests, and staging build dry-run, then retain the resulting run and job-log evidence.

## Required acceptance criteria

Step 6 may be marked COMPLETE only when all of the following are evidenced:

- Server-verified owner credentials and MFA are required to issue an authenticated session.
- RFC 6238 TOTP, encrypted-at-rest secret storage, expiring/attempt-limited challenges, and replay prevention are tested.
- Sessions are opaque, server-side, expiring, revocable, and protected by Secure/HttpOnly/SameSite=Strict cookies.
- Exact Origin/Referer and CSRF protections are enforced for browser-authenticated requests.
- Protected routes enforce least-privilege permissions; unknown routes and methods fail closed.
- No shared-token authentication bypass remains.
- Audit actors are verified owner IDs, and approval decision/execution outcomes are recorded.
- Protected execution requires an atomic, single-use, unexpired approval bound to exact action, target, fingerprint, and applicable budget/currency.
- Positive and negative automated tests pass, followed by isolated staging end-to-end verification.
- RiRi 5.0, production Worker, production D1/R2, and `main` remain untouched.

## Deferred from current MVP

- Recovery-code management, unless separately approved and fully tested.
- Full granular role administration and role-management UI.
- Advanced operational analytics and alerting.

## Safety boundary

This document records source and CI evidence; it does not authorize staging deployment, production changes, secret/permission changes, migration application, destructive actions, or PR merge. Continue implementation only on `riri-6.0-development`. Obtain separate explicit owner approval before any restricted operation.
