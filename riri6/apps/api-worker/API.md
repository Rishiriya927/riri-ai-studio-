# RiRi 6.0 API contract

All protected API routes require a server-validated, MFA-verified owner session cookie. The API Worker does not accept an `OWNER_API_TOKEN` bearer-token authentication fallback. Browser-authenticated requests must satisfy the configured exact Origin/Referer and CSRF checks. Login/enrollment endpoints are listed below and have their own credential/TOTP challenge requirements.

## Authentication routes

- `POST /api/auth/bootstrap/first-owner` — staging-only, one-time first-owner creation. Requires owner-controlled `OWNER_BOOTSTRAP_TOKEN` secret, fixed `OWNER_BOOTSTRAP_OWNER_ID` binding, migrations through 0014, exact allowed Origin, and rate-limited source identity. Credential and token are sent only in a TLS JSON body. The credential is PBKDF2-SHA256 hashed and inserted with owner grants and audit in one D1 batch. The singleton claim prevents replay. Remove the bootstrap secret after use. This route does not enroll TOTP or issue a session.

- `POST /api/auth/mfa/enroll/start` — begin owner-bound authenticator-app TOTP enrollment after server-side owner credential verification.
- `POST /api/auth/mfa/enroll/complete` — verify the enrollment challenge and TOTP code, persist the encrypted TOTP secret, and complete enrollment.
- `POST /api/auth/login/challenge` — verify the owner credential and begin a bounded, expiring MFA login challenge.
- `POST /api/auth/login/complete` — verify the challenge and RFC 6238 code, then issue the server-side session and secure cookies.
- `POST /api/auth/logout` — revoke the current server-side session and clear session/CSRF cookies.

Owner authentication requires the `RIRI_DB` binding, exact `ALLOWED_ORIGIN`, and server-only `OWNER_TOTP_ENCRYPTION_KEY` secret (base64url-encoded 32-byte AES-256-GCM key). The first owner credential and permission grants are not seeded by migrations; use the staging-only one-time bootstrap route above after migration 0014 and owner-controlled configuration are separately approved.

## Routes

- `GET /health` — minimal service health and R2 binding status.
- `GET /api/owner/summary` — project, task and pending approval counts.
- `GET /api/agents` — registered development agent catalog and explicit execution readiness state.
- `GET/POST /api/clients` — list/create CRM client leads; POST accepts name, optional validated email, company and source.
- `GET/POST /api/channels` — list/register YouTube, Instagram, Facebook or other channel records. New records remain disconnected; OAuth and publishing are not implemented.
- `GET /api/audio-voices/google/catalog` — proxy Google Gemini TTS Voices API using a server-side Google Cloud service account. Supports `type` (`prebuilt`, `prompted`, `replicated`), `search`, `pageSize` (max 50) and `pageToken`; returns voice IDs and available language/gender/accent/persona metadata. Google documents that the list endpoint does not support server-side language or gender filters. Requires `GOOGLE_CLOUD_PROJECT_ID`, `GOOGLE_SERVICE_ACCOUNT_EMAIL` and `GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY` Worker secrets, plus enabled Vertex AI API and permissions.\n- `GET /api/audio-voices/catalog` — proxy the authenticated ElevenLabs v2 voice catalogue using the server-side `ELEVENLABS_API_KEY` Worker secret. Supports `language`, `gender`, provider-supported `age` (`young`, `middle_aged`, `old`), `search`, `pageSize` and `cursor`; returns normalized voice metadata and provider preview URLs. Baby, child and teen remain target profile categories and are not mapped to unsupported provider age filters. Never expose the API key to the browser.\n- `GET/POST /api/audio-voices` — read or save owner-selected English/Hindi voice profiles per project. GET requires `?projectId=<project-id>` and returns camelCase profile fields. POST accepts `projectId`, `language` (`en` or `hi`), `gender` (`male` or `female`), `ageCategory` (`baby`, `child`, `young`, `teen`, `mature_adult`, `senior`; defaults to `mature_adult` for older clients), `voiceLabel`, optional `provider` and `providerVoiceId`. Age category describes the intended voice character, not a real speaker age. Stores selection metadata only; it does not call a voice provider or generate speech. Requires migrations `0006_audio_voice_selections.sql` and `0007_voice_age_categories.sql` after migrations `0001`-`0005`.
- `GET/POST /api/movie-timelines` — read/save Movie Editor timeline metadata and tracks. GET requires `?id=<timeline-id>&projectId=<project-id>`. POST accepts `projectId`, optional `id`, `durationMs`, and `tracks: [{id,kind,language,assetId,startMs,durationMs,gainMilliDb,muted}]`. Track assets must already exist in `media_assets` and belong to the same project; supported kinds are dialogue, narration, music, sound_effect and subtitle. Requires migration `0005_movie_studio.sql` after migrations `0001`-`0004`; not live-verified against Cloudflare D1.
- `GET/POST /api/story-projects` — read or save a story project with its Character Bible and ordered scenes. GET requires `?projectId=<project-id>`. POST accepts `projectId`, optional `id`, `title`, `logline`, `language`, `targetAudience`, `characters: [{id,name,species,role,profile}]` and `scenes: [{id,sequence,scene}]`. The referenced project must already exist.
- `GET /api/projects` — latest 100 projects.
- `POST /api/projects` — create a project. JSON: `{"name":"Baxter Adventure Series","description":"..."}`.
- `GET /api/tasks` — latest 100 agent task records.
- `POST /api/tasks` — queue a task record. JSON: `{"agentId":"project-planner","objective":"Plan the next episode","projectId":null}`.
- `GET /api/approvals` — latest 100 approval records.
- `POST /api/approvals` — create a pending approval request. JSON: `{"actionKind":"publish","reason":"Owner review required","taskId":null}`. Supported kinds: `spend`, `publish`, `outreach`, `finance`, `permission_change`, `production_deploy`.
- `POST /api/approvals/:id/decision` — decide one pending approval. JSON: `{"decision":"approved"}` or `{"decision":"rejected"}`. A decision is accepted only while the record is pending; the result is written to the audit log.
- `GET /api/audit-logs` — latest 100 audit events.
- `GET /api/media` — authenticated list of the latest 100 private media asset metadata records; optional `?projectId=<project-id>` scopes the list to a project. Returns metadata only, not object bytes or public URLs.
- `GET /api/media/:assetId/content` — authenticated private R2 content stream for a known media asset. Looks up the private object key through D1, returns `404` for missing metadata/object, sets `private, no-store`, `nosniff` and sandbox CSP headers, and does not issue public URLs. Requires the R2 object and `media_assets` metadata row.
- `POST /api/media` — authenticated upload to private R2 storage. Accepts supported image, video and audio MIME types up to 20 MB. Optional `?projectId=<project-id>` associates the asset with an existing project. The API calculates SHA-256, persists a private `media_assets` metadata row and audit event, and deletes the R2 object if metadata/audit persistence fails. Requires `media_assets` from migration `0003_business_foundations.sql`. The request stream is read with a hard byte limit, including when Content-Length is absent.

## Business HQ development preview

`apps/business-hq/index.html` is wired to the summary, projects, tasks, approvals, audit-log, CRM clients and social channels endpoints. It includes forms to create projects, add CRM leads, register social channels, queue agent task records and request owner approval. The registered AI agent catalog is displayed from `GET /api/agents`. Client and channel lists refresh from the API after creation. New social channels remain disconnected; OAuth and publishing are not implemented. Approval requests can be approved or rejected from the dashboard. The dashboard's legacy bearer-token authentication description is obsolete; protected API requests now require the server-issued owner session cookie.

## Important limitations

The task endpoint records a queued task only; it does not yet dispatch an agent. The current agent catalog is informational and marks execution as not connected; it is not a live autonomous workflow engine. Approval decisions require the verified owner session and persisted permission grants. This dashboard remains a development preview, not a production owner console.

## Database migration note

Apply `0001_initial.sql` followed by `0002_approval_compatibility.sql` to a fresh RiRi 6.0 database. The current development D1 database already has the compatibility columns added manually; do not apply migration 0002 to that existing database because it would attempt to add duplicate columns.

## Before any deployment

- Set `ALLOWED_ORIGIN` to the exact 6.0 dashboard origin.
- Provision `OWNER_TOTP_ENCRYPTION_KEY` as a server-only Worker secret.
- For first-owner setup only, provision `OWNER_BOOTSTRAP_TOKEN` as a 32-byte random base64url secret and `OWNER_BOOTSTRAP_OWNER_ID` as a fixed staging variable. Remove the bootstrap secret immediately after successful initialization.
- Run TypeScript checks, migration tests, API integration tests and security review.
- Use a new staging Worker name; never overwrite the RiRi 5.0 Worker.
- Keep paid generation, external publishing, client outreach, financial actions and production deployment behind explicit owner approval.


## Workflow engine execution boundary

The `workflow-engine` package currently provides in-process agent execution, emits lifecycle events, enforces the task budget approval gate, and offers process-local duplicate suppression keyed by task ID. This is not a durable queue: entries are lost on isolate restart, are not shared across Worker isolates, and do not provide crash recovery or distributed exactly-once execution. The API `POST /api/tasks` remains a database enqueue/record operation and does not dispatch an agent. Durable dispatch requires a separately approved Cloudflare Queues/Workflows design, persistent state transitions, retry/dead-letter policy, and integration tests against staging resources. Do not represent this package as production-ready autonomous orchestration.


## Provider gateway safety boundary

The provider gateway now supports optional preflight cost estimates, validates integer minor-unit costs and currency consistency, verifies adapter identity, and deduplicates identical requests by idempotency key within one process. Reusing a key with a different request is rejected. It does not automatically fall back to another provider. The cache is process-local and is not a billing ledger: before paid production use, persist idempotency keys and provider usage in D1 with a uniqueness constraint and reconcile actual provider charges. No live provider adapters or provider credentials are included in this package yet.


## Finance ledger boundaries

The `finance-ledger` package provides pure validation and calculation helpers for immutable RiRi Credit entries and a separate provider-usage record model. RiRi Credits are positive integer units and are never treated as INR/USD minor currency units. Account balance is derived from grants, debits, credits, adjustments and reversals; debits must pass a sufficient-balance check. Provider costs are tracked separately in integer minor currency units with a three-letter currency code. These helpers do not persist records or provide concurrency guarantees. Before enabling account mutations in the API, add D1 repository transactions/conditional writes, unique idempotency constraints, authorization scopes, and apply migration 0003 only to an approved dedicated staging database. Migration 0003 has not been applied to the current development D1 database.

## Additional domain packages (development-only)

The following pure TypeScript packages are present on `riri-6.0-development` and are covered by Node tests:

- `packages/approval-policy`: protected action categories, external side-effect approval and budget-overrun decisions.
- `packages/movie-studio/src/story-planner.ts`: project/character validation, scene ordering, continuity warnings and planned duration.
- `packages/movie-studio/src/audio-timeline.ts`: multilingual audio tracks, timing/gain validation and export-size estimate.
- `POST /api/audio-generation/preflight`: validates a project/language/text request against its saved voice selection and reports the provider connection boundary. It never submits speech to a provider and currently returns `canGenerate: false` / `execution: "not_connected"`.
- `packages/audio-generation`: provider-neutral English/Hindi speech request validation, explicit provider selection, language capability checks, idempotency conflict protection, and speech job lifecycle. No live speech provider adapter is registered and no paid speech request is made by this package.
- `packages/video-generation`: provider adapter contract, generation request validation, idempotency preparation, job state transitions and retry rules. It does not call a live provider.
- `packages/youtube-publishing`: metadata/chapter/subtitle validation and publishing readiness/approval payload. It does not publish.
- `packages/youtube-analytics`: calculations from supplied snapshots only; no YouTube OAuth or analytics ingestion is connected.
- `packages/crm`: lead consent/opt-out validation and proposal approval state. It does not send outreach or invoices.
- `packages/owner-auth`: integrated owner credential/TOTP challenge flows, encrypted TOTP secret storage, server-side session issuance/validation/revocation, and persisted permission-grant loading. First-owner credential/grant bootstrap and isolated staging E2E verification remain pending.
- `packages/workflow-engine/src/durable-task.ts`: durable task status transition model and dependency gate. This is a domain state machine, not yet a Cloudflare Workflows/Queues persistence integration.
- `packages/finance-ledger`: pure ledger validation and calculation helpers; no D1 repository or transactional debit implementation is connected.

These packages are implementation foundations, not a completed integrated product. Continue to label disconnected/live-provider functionality clearly. Existing CI tests use mocks and do not prove live Cloudflare, OAuth, provider or publishing integration.

## D1 persistence foundations added (not yet wired to API routes)

- `packages/finance-ledger/src/d1-repository.ts` contains a D1 credit repository. Debit uses one conditional SQL insert that checks the derived ledger balance in the same statement; the migration adds a unique reference index for retry idempotency.
- `packages/owner-auth/src/d1-session-repository.ts` maps owner session rows and supports conditional revocation. It depends on the `owner_sessions` table in migration 0004.
- `database/migrations/0004_security_ledger_constraints.sql` adds unique indexes for credit references and provider request IDs, plus the owner session table.
- Both repositories have mocked adapter tests. These tests do not prove real D1 transaction/concurrency behavior.
- Migration 0004 depends on migrations 0001-0003. Later owner-auth migrations 0009-0012 define TOTP replay protection, owner credentials/MFA challenges, login rate limits, and permission grants. These migrations are code artifacts and must not be applied without separate owner approval; the current Worker authentication is session-cookie based, not bearer-token based.

- `packages/workflow-engine/src/d1-run-repository.ts` adds D1 workflow-run creation with idempotency-key deduplication and compare-and-set status transitions. It relies on `workflow_runs` from migration 0003. It is a persistence adapter, not yet wired to the API task route or a Cloudflare Queue/Workflow dispatcher.
- Mocked tests cover duplicate creation, allowed/blocked transitions, stale concurrent updates and JSON validation. Real D1 concurrency and retry behavior still require staging verification.

- `packages/media-assets/src/d1-repository.ts` adds metadata-only D1 persistence for private R2 assets: create, get by ID, and bounded project listing. It validates 20 MB metadata size, SHA-256 format, language code, visibility and JSON metadata. It does not upload bytes, generate signed URLs, or expose public URLs; those remain separate API/storage integration work.
- Media repository tests use a mocked D1 adapter and do not verify actual R2/D1 behavior.

- `database/migrations/0005_movie_studio.sql` adds story-project, character, scene, movie-timeline and timeline-track tables. It depends on the earlier RiRi 6.0 migrations, including media asset metadata.
- `packages/movie-studio/src/d1-timeline-repository.ts` validates timeline duration, track timing, language, gain and unique track IDs, then saves timeline metadata and its track set in one D1 batch. Reads map stored tracks back into the Movie Studio timeline model.
- Timeline persistence tests use a mocked D1 batch interface. The API routes and visual Movie Editor are not yet connected to this repository; migration 0005 has not been applied to Cloudflare.

- `packages/movie-studio/src/d1-story-repository.ts` adds batched D1 persistence for story projects, character profiles and ordered scenes. It validates unique character IDs, unique positive scene sequence numbers, and JSON object payloads. It loads characters and scenes with the story project.
- `tests/story-project-d1.test.mjs` covers story validation and mocked batch save/load. This repository is not yet exposed through Worker API routes or wired to the Business HQ dashboard.


## Story Studio API implementation boundary

The authenticated Story Studio route uses the D1 story repository to persist project metadata, character profiles and scene JSON. It requires migration `0005_movie_studio.sql` after migrations `0001`-`0004`; it is code-complete for development but cannot be exercised against the current Cloudflare D1 until the approved isolated staging database has the full migration chain. The CI tests use mocked D1 and do not prove live D1 behavior. No migration has been applied and no Worker has been deployed.
