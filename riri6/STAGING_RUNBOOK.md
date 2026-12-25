# RiRi 6.0 isolated staging runbook

## Isolation rules
- Work only on `riri-6.0-development` for this development task.
- Keep RiRi 5.0 `main`, its Worker (`riri-ai-backend`), and all production bindings untouched. Never point staging at production resources.
- Use only the dedicated RiRi 6.0 staging D1 and R2 resources below.
- Never put Cloudflare credentials, passwords, TOTP secrets, bootstrap tokens, encryption keys, session tokens or provider keys in Git, logs or chat.
- Do not merge, deploy to production, change secrets/permissions, spend money, apply migrations or perform destructive actions without separate explicit owner approval.

## Staging resources
| Resource | Name | Identifier / binding |
| --- | --- | --- |
| Worker | `riri-ai-business-os-6-staging` | Wrangler `staging` environment |
| D1 database | `riri6-staging-business-db` | `a562212b-0b2e-4dea-94df-1f6f6133007d`, binding `RIRI_DB` |
| R2 bucket | `riri6-staging-media-storage` | binding `RIRI_MEDIA` |
| Pages origin | `https://riri6-staging.pages.dev` | `ALLOWED_ORIGIN` |

## Verified staging evidence (2026-12-25)
- Branch `riri-6.0-development` HEAD before these documentation corrections: `0afef397669fffc811465209e565d377a69395b6`.
- GitHub Actions run `51749950002` completed successfully for that SHA and executed the staging deployment job.
- Cloudflare staging Worker deployment was verified at version `634ac9b2-5012-4b8b-ba14-36e2d5f42d9c` with 100% configured traffic.
- Dedicated staging D1 inspection found the lease columns/indexes associated with migration 0004 and the `owner_bootstrap_state` table from migration 0014.
- Aggregate checks showed zero bootstrap claims, owner credentials, TOTP credentials and owner sessions at the last check.
- This does NOT prove that every migration 0001–0014 was applied in order. Do not infer migration history from selected table presence.
- CI uses mocked D1/R2 bindings for repository and integration tests; these are not real Cloudflare integration tests. A successful CI run and Worker build do not prove deployed staging authentication, D1 transaction behavior, R2 persistence or end-to-end approval execution.

## Owner authentication implementation
The Worker source integrates server-side owner credential verification, RFC 6238 TOTP enrollment/login, encrypted TOTP secret storage, MFA-verified sessions, session validation/revocation, exact-origin and CSRF checks, and deny-by-default route/method authorization. It does not accept an `OWNER_API_TOKEN` authentication bypass.

The staging-only `POST /api/auth/bootstrap/first-owner` route:
- Requires `ENVIRONMENT=staging`, configured bootstrap token and fixed server-side owner ID.
- Requires exact Origin/Referer checks, JSON content type, Cloudflare source identity and persistent rate limiting.
- Validates a canonical 32-byte base64url token using constant-time comparison.
- Stores the initial credential as a salted PBKDF2-SHA256 hash.
- Atomically claims the singleton, creates the credential, grants 13 owner permissions and writes an audit event.
- Does not enroll TOTP or issue a session.

## Remaining owner-operated staging acceptance
1. Confirm the exact owner identity and provision the bootstrap token and TOTP encryption key directly as Cloudflare staging secrets. Never send secret values in chat.
2. Confirm the required migration chain is complete on this dedicated D1 before invoking bootstrap; migration 0014 table presence alone is not proof of all migrations.
3. Perform first-owner bootstrap once over TLS; verify the audit event and reject a replay.
4. Immediately remove the bootstrap-token secret after successful bootstrap.
5. Enroll authenticator-app TOTP; test invalid, expired, over-attempt, wrong-owner and replayed codes.
6. Verify MFA login, Secure/HttpOnly/SameSite=Strict cookie attributes, session expiry and logout revocation.
7. Verify exact Origin/Referer, CSRF, permission allow/deny, unknown-route denial and privilege-escalation rejection.
8. Verify approval action/target/fingerprint/expiry/budget binding, replay denial and audit outcomes.
9. Use non-production records only. Provider calls/spending require separate explicit approval.

## Completion boundary
Step 6 is NOT certified complete. First-owner bootstrap and live deployed staging security E2E acceptance remain outstanding. A successful CI run or Worker deployment alone is insufficient.

## Safety boundary
No production write, production deployment, PR merge, destructive action or paid provider call is authorized by this runbook. RiRi 5.0 remains isolated and untouched.
