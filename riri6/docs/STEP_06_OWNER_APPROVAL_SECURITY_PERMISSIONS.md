# RiRi 6.0 Step 6 — Owner Approval and Security Permissions

Branch: `riri-6.0-development`
Status: IN PROGRESS — source implementation, automated tests, and first-owner bootstrap code are present; isolated staging end-to-end acceptance remains pending.

## Implemented source controls

- Server-side owner credential verification using salted PBKDF2-SHA256 hashes.
- RFC 6238 TOTP enrollment and verification, AES-256-GCM encrypted secret storage, bounded expiring challenges, and replay-counter protection.
- Opaque server-side sessions with Secure, HttpOnly, SameSite=Strict cookies and logout revocation.
- Exact configured Origin/Referer and CSRF checks.
- Persisted permission grants and deny-by-default route/method enforcement; no `OWNER_API_TOKEN` authentication bypass.
- Atomic, action/target/fingerprint/expiry/budget-bound single-use approval consumption and execution audit.
- Staging-only first-owner bootstrap route guarded by owner-controlled 32-byte bootstrap secret and fixed server-side owner ID. It atomically creates the singleton claim, PBKDF2 credential hash, 13 owner permissions, and audit event. It does not issue a session or bypass MFA.

## New bootstrap files

- `packages/owner-auth/src/first-owner-bootstrap.ts`
- `tests/owner-auth.first-owner-bootstrap.test.mjs`
- `database/migrations/0014_owner_bootstrap_state.sql`

The route is disabled outside staging and remains inert until owner-controlled bootstrap bindings are configured. Bootstrap must run once; then remove the bootstrap token secret. TOTP enrollment remains separate.

## Required remaining proof

1. Run full CI and Worker staging build dry-run for this code.
2. Review the bootstrap implementation and approve the intended owner identity.
3. Separately approve migrations 0001–0014 on the dedicated staging D1 only.
4. Provision bootstrap token, owner ID, and TOTP encryption key directly in staging; never share secret values in chat.
5. After separate staging deployment approval, bootstrap the owner once, remove the bootstrap token secret, enroll TOTP, and run positive/negative authentication, session, permission, logout, and approval-execution E2E tests.
6. Do not mark Step 6 COMPLETE until isolated staging E2E evidence passes.

## Operational restrictions

No migration application, secrets/permissions changes, deployment, production writes, merge, destructive action, or paid provider use is authorized by this code commit. Keep RiRi 5.0 and `main` untouched.
