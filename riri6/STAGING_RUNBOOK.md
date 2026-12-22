# RiRi 6.0 staging integration runbook

This runbook records the isolated staging environment and its verified deployment gates.

## Isolation rules

- Keep RiRi 5.0 `main`, its Worker (`riri-ai-backend`), and production bindings untouched.
- Deploy only to `riri-ai-business-os-6-staging`; never deploy to the production Worker.
- Keep RiRi 5.0 `main` and `riri-ai-backend` unchanged. Never point staging at the production Worker, production D1, or production R2 resources.
- Use only the staging D1 and R2 resources listed below.
- Do not run destructive migrations against an existing database.
- Never put Cloudflare credentials, API tokens, or Owner API tokens in Git or chat.

## Provisioned staging resources

| Resource | Name | Identifier / binding |
| --- | --- | --- |
| Worker (target) | `riri-ai-business-os-6-staging` | Wrangler staging environment |
| D1 database | `riri6-staging-business-db` | `a562212b-0b2e-4dea-94df-1f6f6133007d`, binding `RIRI_DB` |
| R2 bucket | `riri6-staging-media-storage` | binding `RIRI_MEDIA` |
| Pages dashboard | `riri6-staging.pages.dev` | allowed origin |

A separate Worker named `riri6-api-preview` exists. It is a limited preview/health-check Worker with a different API surface and a `RIRI6_DB` binding. It is not the target staging API and must not be mistaken for a successful deployment of the full API Worker.

## Worker configuration

The source configuration is `apps/api-worker/wrangler.jsonc`. Its `staging` environment targets the dedicated staging Worker, D1, and R2 resources and sets:
- `ENVIRONMENT=staging`
- `ALLOWED_ORIGIN=https://riri6-staging.pages.dev`
- `RIRI_DB` → staging D1
- `RIRI_MEDIA` → staging R2

Secrets must be configured outside Git:
- `OWNER_API_TOKEN` → generated owner credential, stored as a Worker secret.
- `CLOUDFLARE_API_TOKEN` → GitHub Actions repository secret used only for manual staging deployment.

The Cloudflare deployment token must be scoped to the relevant account and the minimum permissions needed to deploy Workers and access the referenced D1/R2 resources. Never use the Global API Key.

## CI and deployment

The workflow `.github/workflows/riri6-ci.yml` runs typecheck, validation, tests, and a staging dry-run on branch changes. A real staging deploy is gated to manual `workflow_dispatch` only and uses `secrets.CLOUDFLARE_API_TOKEN`. If the secret is absent, the workflow explicitly skips deployment.

Deployment must remain manual and staging-only. Do not merge to `main` or alter `riri-ai-backend`.

## Verification sequence

1. Run `npm install`, `npm run check`, and `npm test` from `riri6/`.
2. Confirm the dry-run uses the staging Worker name and only staging D1/R2 bindings.
3. Add the scoped Cloudflare API token to GitHub Actions as `CLOUDFLARE_API_TOKEN`; never paste it into chat.
4. Configure `OWNER_API_TOKEN` as a Cloudflare Worker secret for the staging Worker only.
5. Manually dispatch the workflow and verify that the deploy job completes successfully.
6. Verify `GET /health`, unauthenticated API rejection, authenticated owner flows, CORS rejection for unapproved origins, D1 reads/writes, and private R2 upload/download using non-production test data.
7. Clean up only explicitly created test records/files; never reset or drop the staging database as a shortcut.

## Current verification boundary

- Repository CI has passed typecheck/validation and 116 tests.
- Wrangler staging dry-run has succeeded with the expected staging D1/R2 bindings.
- Staging D1 migrations through migration 0007 were applied and verified.
- The limited `riri6-api-preview` Worker exists, but the full target staging Worker has not yet been verified as deployed.
- The repository's unit tests use mocked D1/R2 bindings and are not real Cloudflare integration tests.
- Real D1/R2 integration and end-to-end API tests remain pending until the full staging Worker is deployed and secrets are configured.
