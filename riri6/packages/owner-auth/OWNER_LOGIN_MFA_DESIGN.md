# Owner Login and MFA — Implemented Flow and Remaining Bootstrap Gate

## Current implementation status

The API Worker now integrates server-side owner credential verification, RFC 6238 TOTP enrollment and login verification, encrypted TOTP secret storage, MFA-verified session issuance, session validation/revocation, exact-origin and CSRF checks, and deny-by-default permission enforcement.

The relevant API routes are:
- `POST /api/auth/mfa/enroll/start`
- `POST /api/auth/mfa/enroll/complete`
- `POST /api/auth/login/challenge`
- `POST /api/auth/login/complete`

The Worker requires the `RIRI_DB` D1 binding, `ALLOWED_ORIGIN`, and the server-only `OWNER_TOTP_ENCRYPTION_KEY` secret. The encryption key is base64url-encoded 32-byte key material used for AES-256-GCM TOTP secret encryption. It must never be committed, logged, or shared in chat.

Protected API requests authenticate only through a persisted server-side session cookie. The cookie is host-only, Path=/, Secure, HttpOnly, and SameSite=Strict. Cookie-authenticated browser requests require the exact configured Origin/Referer and CSRF validation. The API Worker contains no `OWNER_API_TOKEN` bearer-token fallback.

## First-owner bootstrap — unresolved blocker

Migration `0010_owner_credentials_mfa_challenges.sql` creates `owner_credentials` but deliberately inserts no owner credential. The login and MFA enrollment flows require an existing valid owner credential. Migration `0012_owner_permission_grants.sql` creates the permission-grant table but seeds no grants.

The reviewed source does not establish a safe, owner-operated initial credential bootstrap procedure or permission-grant bootstrap tool. This is a release blocker for real staging authentication. Do not:
- invent or hard-code an owner credential;
- seed credential hashes or permission grants through an ad-hoc SQL command;
- bypass MFA or restore a shared bearer token;
- expose credentials, hashes, TOTP secrets, encryption keys, or session tokens in logs or chat.

A dedicated, reviewed, one-time bootstrap mechanism must be designed, tested, audited, and explicitly approved before provisioning the first owner. It must bind to the intended owner identity, prevent repeat initialization, apply rate limits, and avoid logging credential material.

## Required runtime verification

After the bootstrap mechanism, schema, secrets, and staging Worker are separately approved and provisioned, verify:

1. Valid owner credential challenge succeeds; invalid credentials fail generically and are rate-limited.
2. TOTP enrollment creates a pending secret encrypted at rest and bound to the verified owner/challenge.
3. Valid RFC 6238 code completes enrollment; invalid, expired, over-attempt, wrong-owner, and replayed challenges fail.
4. Login requires both credential and TOTP verification before session issuance.
5. Session cookie attributes are Secure, HttpOnly, SameSite=Strict, host-only, and Path=/.
6. Missing, malformed, expired, revoked, or non-MFA sessions are rejected.
7. Exact Origin/Referer and CSRF validation reject cross-origin or token-mismatched state changes.
8. Permission grants are loaded from D1 for the verified owner; missing grants and unknown route/method combinations fail closed.
9. Logout revokes the server-side session and subsequent use of that cookie fails.
10. Audit events use the verified owner ID and never record raw passwords, TOTP codes, or session tokens.

## Database and deployment gates

- Migrations 0009–0013 are code artifacts. They must not be applied to any database without separate explicit owner approval. Migration 0013 adds approval execution-gate schema and is required for the complete protected execution test.
- The intended staging target is `riri-ai-business-os-6-staging`, using the dedicated staging D1 and R2 bindings in `apps/api-worker/wrangler.jsonc`. A separate preview Worker is not the target staging API.
- The CI workflow performs a staging dry-run. It can deploy only through manual `workflow_dispatch` or an explicitly marked `[deploy-staging]` push and requires `CLOUDFLARE_API_TOKEN`. Do not trigger deployment or alter secrets without separate approval.
- Do not touch RiRi 5.0, production Worker/D1/R2, or `main`.

## Step 6 completion rule

Do not mark Step 6 COMPLETE until the owner bootstrap is safely implemented and reviewed, required staging schema and secrets are owner-approved and provisioned, and the full isolated staging E2E flow passes with positive and negative evidence. Passing mocked tests and a Worker dry-run alone are insufficient.
