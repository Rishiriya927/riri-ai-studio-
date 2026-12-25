# RiRi 6.0 isolated staging runbook

This runbook describes the intended isolated staging target and the remaining owner-controlled setup gates. It does not authorize deployment, secret changes, permission changes, or database migrations.

## Isolation rules

- Work only from `riri-6.0-development` for this development task.
- Keep RiRi 5.0 `main`, its Worker (`riri-ai-backend`), and all production bindings untouched.
- The intended RiRi 6.0 staging Worker is `riri-ai-business-os-6-staging`.
- Use only the dedicated staging D1 and R2 resources below. Never point staging at production resources.
- Do not apply migrations without separate explicit owner approval.
- Never put Cloudflare credentials, password material, TOTP secrets, encryption keys, session tokens, or provider keys in Git, issues, logs, or chat.

## Intended staging resources (configuration evidence)

| Resource | Name | Identifier / binding |
| --- | --- | --- |
| Worker | `riri-ai-business-os-6-staging` | Wrangler `staging` environment |
| D1 database | `riri6-staging-business-db` | `a562212b-0b2e-4dea-94df-1f6f6133007d`, binding `RIRI_DB` |
| R2 bucket | `riri6-staging-media-storage` | binding `RIRI_MEDIA` |
| Pages origin | `https://riri6-staging.pages.dev` | configured `ALLOWED_ORIGIN` |

A separate Worker named `riri6-api-preview` has previously been observed with a different API surface and `RIRI6_DB` binding. It is not evidence that the full target staging API Worker is deployed. Reconfirm the intended staging target before any owner-approved deployment.

## Current Worker authentication configuration

The current API Worker source declares these relevant bindings:

- `RIRI_DB`: D1 database binding.
- `ALLOWED_ORIGIN`: exact browser origin used for login and cookie-authenticated request validation.
- `OWNER_TOTP_ENCRYPTION_KEY`: Cloudflare Worker secret containing a base64url-encoded 32-byte AES-256-GCM key. The key must never be committed or pasted into chat.

The current API Worker does **not** accept `OWNER_API_TOKEN` as an authentication bypass. Protected requests require a server-validated, MFA-verified session cookie and persisted permission grants. The cookie is Secure, HttpOnly, host-only, Path=/, and SameSite=Strict; state-changing browser requests also require Origin/Referer and CSRF validation.

### Owner bootstrap blocker

Migration `0010_owner_credentials_mfa_challenges.sql` creates the owner credential table but intentionally seeds no owner credential. The login/enrollment routes verify against an existing server-managed owner credential; the reviewed source and runbooks do not currently provide a safe, owner-operated first-credential bootstrap procedure or a verified bootstrap CLI. Permission migration `0012_owner_permission_grants.sql` also seeds no grants.

Therefore, do not attempt staging login or enable the authentication flow until a reviewed bootstrap process exists and the owner has explicitly approved its use. Do not invent a credential row, bypass the login flow, or reintroduce a bearer token.

## Additional runtime configuration

The protected ElevenLabs speech execution path additionally requires:
- `ELEVENLABS_API_KEY` as a server-side Worker secret;
- `ELEVENLABS_COST_PER_1000_CHARS_MINOR` as a conservative integer estimate;
- `ELEVENLABS_BILLING_CURRENCY` as the matching three-letter currency code.

These settings are not required to test the basic login/session path. No provider request or spending is authorized by this runbook.

## Workflow and deployment gates

- `.github/workflows/riri6-ci.yml` runs typecheck, validation, unit/integration tests, and a staging Worker dry-run on pushes to `riri-6.0-development`.
- The same workflow contains a real staging deployment step for manual `workflow_dispatch`, and also for a push whose commit message contains `[deploy-staging]`.
- The deploy step requires `CLOUDFLARE_API_TOKEN`. A dry-run is not a deployment.
- Do not manually dispatch the workflow, add the deploy marker, create/change secrets, or deploy unless the owner separately approves that exact action.
- Never merge to `main` or deploy to RiRi 5.0.

## Staging verification sequence — pending owner authorization

1. Review and approve a secure first-owner credential bootstrap design. The bootstrap must be one-time, bound to the intended owner, rate-limited, auditable, and must not expose the password or hash in logs.
2. Confirm the exact isolated staging Worker, D1 and R2 resource identities.
3. Separately approve and apply the required migrations to the dedicated staging D1 only. The current Step 6 schema includes migrations 0009–0013; migration 0013 remains unapplied unless separately authorized.
4. Configure `OWNER_TOTP_ENCRYPTION_KEY` and any other required secrets directly in the correct staging secret store. Never share secret values in chat.
5. Provision the first owner credential and the minimum required permission grants using the approved bootstrap procedure.
6. Only after separate deployment approval, deploy the staging Worker through the manual staging workflow.
7. Verify login challenge, TOTP enrollment and verification, session cookie attributes, protected read/write permissions, denied missing grants, CSRF/origin rejection, logout/revocation, and audit attribution.
8. Verify the protected speech approval path only if provider use and spending are separately approved. Confirm exact action/target/fingerprint, budget/currency, expiry, single-use replay denial, and audit outcomes.
9. Use non-production test records only. Clean up only records/files explicitly created for the test; never reset or drop the staging database as a shortcut.

## Current verification boundary

- Latest verified code CI run before the documentation-only updates: run `51738835486`, successful for commit `b5171010e66581613ceeb5fb21a42a8afcb6c7c3`; 223/223 unit tests passed and the staging Worker dry-run passed.
- That run did not deploy the staging Worker.
- The documentation update commit itself has no associated push workflow run at the time of this check.
- A complete real staging login-to-protected-action E2E run has not been evidenced.
- First-owner credential bootstrap and permission-grant provisioning are explicit blockers.
- No deployment, migration application, secret change, production write, merge, or paid provider call is authorized by this runbook.
