# RiRi 6.0 Preview Infrastructure — 2026-12-22

## Isolated preview Worker deployed

- Worker name: `riri6-api-preview`
- URL: `https://riri6-api-preview.udaandigitalstudio533.workers.dev`
- Health endpoint: `GET /health` (also `GET /api/health`)
- D1 binding: `RIRI6_DB`
- Bound database: `riri6-staging-business-db`
- Worker deployment ID: `b554d096-4243-415e-8633-6f35ef854ea7`
- Source: `workers/preview/src/index.js`
- Config: `workers/preview/wrangler.toml`

This is a new isolated Worker. It does not replace, update, or route traffic through the RiRi 5.0 production Worker `riri-ai-backend`.

The health endpoint checks that the D1 binding can execute `SELECT 1`. It does not expose secrets or user data. The public endpoint is enabled on workers.dev. An external HTTP health request could not be independently completed from the development environment, so runtime health is not yet marked verified.

## Existing staging database schema discovered

The Cloudflare D1 database `riri6-staging-business-db` already contains 20 application tables plus Cloudflare's internal `_cf_KV` table. The application tables are:

- `agent_registry`
- `agent_tasks`
- `approval_events`
- `approvals`
- `audio_voice_selections`
- `audit_logs`
- `channels`
- `clients`
- `credit_ledger`
- `media_assets`
- `movie_timeline_tracks`
- `movie_timelines`
- `owner_sessions`
- `projects`
- `provider_usage`
- `story_characters`
- `story_projects`
- `story_scenes`
- `workflow_runs`

This read-only schema query returned 20 application tables plus `_cf_KV`. The D1 list endpoint's `num_tables` field reported 0, which did not match the live SQLite catalog; use the catalog query as the authoritative schema evidence.

## Migration safety finding

A proposed generic schema draft conflicted with the existing `projects` table (it expects a different column layout, including `owner_user_id`). The D1 batch returned a schema error and the database catalog was checked afterward. No schema changes from that batch were committed. The draft migration file in Git was replaced with a non-executable safety notice.

Do not apply a generic initial migration. First inspect the complete existing table definitions, foreign keys, indexes, and application code; then write a forward-only, additive migration compatible with the established schema.

## Remaining preview checks

- [x] Create isolated Worker source and Wrangler configuration in the development branch.
- [x] Deploy isolated Worker with a dedicated staging D1 binding.
- [x] Enable its workers.dev endpoint.
- [x] Confirm deployed binding and endpoint configuration through Cloudflare's Worker architecture inspection.
- [ ] Complete an external HTTP health request and verify the D1 health response.
- [ ] Reconcile the existing staging schema with the 6.0 frontend and API data model.
- [ ] Implement authentication before exposing project or owner data APIs.
- [ ] Add contract and smoke tests.
- [ ] Connect the 6.0 frontend only after preview checks pass.

## Safety

All work remains on `riri-6.0-development`. No change was made to `main`, the production Worker, or the production KV namespace.
