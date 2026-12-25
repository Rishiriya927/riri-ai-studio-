# RiRi 6.0 isolated staging runbook

## Isolation rules

- Work only on `riri-6.0-development` for this development task.
- Keep RiRi 5.0 `main`, its Worker (`riri-ai-backend`), and all production bindings untouched. Never point staging at production resources.
- The intended RiRi 6.0 staging Worker is `riri-ai-business-os-6-staging`.
- Use only the dedicated staging D1 and R2 resources below.
- Do not apply migrations, deploy, change secrets/permissions, spend money, or merge without separate explicit owner approval.
- Never put Cloudflare credentials, passwords, TOTP secrets, bootstrap tokens, encryption keys, session tokens, or provider keys in Git, logs, or chat.

## Intended staging resources

| Resource | Name | Identifier / binding |
| --- | --- | --- |
| Worker | `riri-ai-business-os-6-staging` | Wrangler `staging` environment |
| D1 database | `riri6-staging-business-db` | `a562212b-0b2e-4dea-94df-1f6f6133007d`, binding `RIRI_DB` |
| R2 bucket | `riri6-staging-media-storage` | binding `RIRI_MEDIA` |
| Pages origin | `https://riri6-staging.pages.dev` | `ALLOWED_ORIGIN` |

A separate preview Worker `riri6-api-preview` has a different API surface and `RIRI6_DB` binding. It is not evidence that the intended staging API Worker is deployed. Reconfirm the target before any approved deployment.

## Authentication and bootstrap

The current API Worker uses server-validated MFA owner sessions, exact configured Origin/Referer and CSRF checks, persisted D1 permissions, and deny-by-default route/method authorization. It does not accept an `OWNER_API_TOKEN` authentication bypass.

Required runtime bindings:
- `RIRI_DB`: dedicated staging D1.
- `ALLOWED_ORIGIN`: exact dashboard origin.
- `OWNER_TOTP_ENCRYPTION_KEY`: server-only base64url 32-byte AES-256-GCM key.
- `OWNER_BOOTSTRAP_OWNER_ID`: fixed server-side owner identity for first setup.
- `OWNER_BOOTSTRAP_TOKEN`: temporary server-only base64url secret representing 32 random bytes.

The staging-only route `POST /api/auth/bootstrap/first-owner` creates the first owner credential as a salted PBKDF2-SHA256 hash, grants the 13 owner permissions, and writes an audit event in one D1 batch. It is guarded by exact origin, Cloudflare source identity, persistent rate limiting, a constant-time bootstrap-token check, and a singleton one-time claim. Owner ID is not accepted from the request body. The route does not enroll TOTP or issue a session. It is unavailable unless `ENVIRONMENT=staging` and both bootstrap bindings exist.

**Do not call the bootstrap route until migration 0014 is approved/applied and the owner has approved the configured owner identity.** After a successful bootstrap, remove the `OWNER_BOOTSTRAP_TOKEN` secret. Then complete authenticator-app TOTP enrollment and test the normal login/session flow.

## Migration gate

The current source migration chain includes 0001–0014. Migration `0014_owner_bootstrap_state.sql` creates only the single-use bootstrap claim table. It does not seed credentials or grants. All migrations are code artifacts only; they have not been applied to staging or production by this development work.

Apply migrations 0001–0014 only to the dedicated staging D1 after separate explicit owner approval. Never run a broad reset/drop or apply these migrations to RiRi 5.0 resources.

## CI and deployment gate

- `.github/workflows/riri6-ci.yml` runs typecheck, validation, tests, and a staging Worker build dry-run on pushes to `riri-6.0-development`.
- The workflow contains a real staging deployment step for manual `workflow_dispatch` and commits marked `[deploy-staging]`.
- The deploy step requires `CLOUDFLARE_API_TOKEN`. A dry-run is not a deployment.
- Do not manually dispatch the workflow, add the deploy marker, change secrets, or deploy without separate approval.
- Never merge the draft PR or deploy to `main`.

## Required isolated staging E2E acceptance

After separate owner approval for migrations, secret provisioning, and staging deployment:

1. Confirm exact Worker, D1, R2 and Pages-origin identities.
2. Verify first-owner bootstrap succeeds once and a second/replayed attempt is rejected.
3. Verify no plaintext credential, bootstrap token, or secret appears in D1 audit detail or logs.
4. Remove the bootstrap token secret after success.
5. Enroll authenticator-app TOTP; verify encrypted-at-rest secret handling and reject invalid, expired, over-attempt, wrong-owner, and replayed codes.
6. Verify login requires both owner credential and TOTP before session issuance.
7. Verify Secure, HttpOnly, SameSite=Strict, host-only session cookie attributes, session expiry and logout revocation.
8. Verify exact Origin/Referer and CSRF checks, permission allow/deny, unknown-route denial, and privilege-escalation rejection.
9. Verify approval execution binds exact action, target, request fingerprint, expiry, budget and currency; test replay denial and audit outcomes.
10. Use only non-production test records. Provider requests/spending require separate explicit approval.

## Test evidence boundary

CI uses mocked D1/R2 bindings for repository and integration tests; these are not real Cloudflare integration tests. A successful CI run and Worker build dry-run do not prove deployed staging authentication, D1 transaction behavior, R2 persistence, or end-to-end approval execution.

Latest earlier successful code CI evidence: run `51738835486` for commit `b5171010e66581613ceeb5fb21a42a8afcb6c7c3`, with 223/223 unit tests and staging Worker dry-run passing. New bootstrap code requires its own passing CI run. No staging deployment or migration application is evidenced.

## Safety boundary

No staging deployment, migration application, secrets/permissions changes, production writes, merge, destructive action, or paid provider call is authorized by this runbook. RiRi 5.0 remains isolated and untouched.
