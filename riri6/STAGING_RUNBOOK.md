# RiRi 6.0 staging integration runbook

This runbook prepares an isolated Cloudflare staging environment. It does not create resources, configure secrets, or deploy anything.

## Isolation rules

- Keep RiRi 5.0 `main`, its Worker (`riri-ai-backend`), and its production bindings untouched.
- Use a dedicated staging Worker name, D1 database, and R2 bucket. Never point staging at the existing development D1/R2 resources or any RiRi 5.0 resource.
- Do not run destructive migrations against an existing database.
- Do not put API tokens, Cloudflare credentials, or other secrets in Git or chat.

## Required staging resources

Create these separately in the Cloudflare dashboard only after owner approval:

| Resource | Suggested name | Purpose |
| --- | --- | --- |
| Worker | `riri-ai-business-os-6-staging` | Isolated API runtime |
| D1 database | `riri6-staging-business-db` | Staging application data |
| R2 bucket | `riri6-staging-media-storage` | Private staging uploads |

Record the new D1 database ID. Keep the R2 bucket private and do not enable public access.

## Database setup

For a brand-new staging D1 database only, apply migrations in order:

1. `database/migrations/0001_initial.sql`
2. `database/migrations/0002_approval_compatibility.sql`

Do not apply migration 0002 again if its columns already exist. Verify the expected application tables before connecting the Worker.

## Worker configuration checklist

Create a staging-specific Wrangler environment/configuration that uses only the staging Worker name, staging D1 ID, and staging R2 bucket. Do not copy production resource identifiers. Required bindings:

- `RIRI_DB` → staging D1 database
- `RIRI_MEDIA` → staging R2 bucket
- `ENVIRONMENT` → `staging`
- `OWNER_API_TOKEN` → set as a Cloudflare Worker secret outside Git
- `ALLOWED_ORIGIN` → exact staging dashboard origin

The current base `wrangler.jsonc` is the development configuration. The staging deployment script is not evidence that a staging environment is fully configured.

## Verification sequence

1. Run `npm ci` from `riri6/`.
2. Run `npm run check` and `npm test`.
3. Confirm the staging Worker configuration references only staging resources.
4. Configure secrets and variables directly in Cloudflare.
5. Deploy only after explicit owner approval.
6. Verify `GET /health`, authenticated owner summary, project/task/approval flows, audit logging, and private R2 upload/download behavior using non-production test data.
7. Confirm unauthenticated API requests fail and unapproved CORS origins are rejected.
8. Delete test records/files through an approved cleanup process; do not drop or reset the database as a shortcut.

## Current verification boundary

The repository's Node tests use mocked D1/R2 bindings. They validate Worker request handling but are not real Cloudflare integration tests. Real D1/R2 verification remains pending until an isolated staging environment is explicitly provisioned and deployed.
