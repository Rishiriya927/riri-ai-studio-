# RiRi 6.0 — Frontend Baseline Audit

**Branch:** `riri-6.0-development`  
**Audited file:** `index.html`  
**Audit scope:** Static source inspection only. No runtime tests or production changes were performed.

## 1. Existing application surface

The current page is branded RiRi AI Studio 5.0 and exposes:

- Dashboard
- Story Studio
- Characters
- Scene Planner
- AI Generation
- Audio Studio
- Music Studio
- Movie Editor
- Credit Manager
- Owner Security
- Settings

## 2. Persistence findings

The page uses browser `localStorage` for project/story/character/scene and several creative-library records. The Music Studio also opens an IndexedDB database for imported media. These mechanisms are browser-local and do not provide cross-device or account-level persistence by themselves.

**6.0 implication:** define authenticated server APIs and a database schema before migrating project, story, character, scene, and user-owned library records. Include export/import compatibility and migration tests.

## 3. Existing backend contract observed in the frontend

The configured default backend URL is:

`https://riri-ai-backend.udaandigitalstudio533.workers.dev`

The frontend sends:
- `X-Studio-Pass` for image, video, audio, video-status and Magic Hour account requests.
- `X-Owner-Pass` for owner summary and Baxter wallet operations.

Observed API paths:
- `POST /api/image`
- `POST /api/video`
- `GET /api/video/status?id=...`
- `POST /api/audio`
- `GET /api/magichour-account`
- `GET /api/owner/summary`
- `GET /api/owner/baxter-wallet`
- `POST /api/owner/baxter-wallet/record`

This is a frontend call-site inventory, not proof that every endpoint is currently healthy or that the Worker implementation matches every request.

## 4. Security observations

- Studio Pass and Owner Pass are entered in password inputs and sent as request headers.
- The page comments indicate that the Owner Pass is not persisted by the page.
- Do not put provider API keys, access codes, or production secrets into this repository.
- Before 6.0 launch, verify server-side authorization, rate limits, input validation, CORS policy, error redaction, and audit-event handling.
- Never copy Production secrets into a development environment or commit them to Git.

## 5. Feature capability boundaries visible in the source

- Music Studio is a free-first prompt/import workflow using external providers; the visible page does not establish native music-model generation by RiRi itself.
- Shayari voice preview uses browser speech synthesis; it is not evidence of a managed voice-provider integration.
- Movie Editor indicates that final MP4 editing/clip assembly is not connected.
- Credit Manager describes provider balance separately from Cloudflare Workers AI usage. Provider credit and internal RiRi credit must remain distinct concepts.
- Owner/Baxter records include a note that counts are request/event records and KV storage is best-effort; they should not be presented as a complete billing or audit ledger.

## 6. Recommended 6.0 work sequence

1. **Environment isolation:** create a separate 6.0 Worker and non-production bindings; leave `riri-ai-backend` Production untouched.
2. **Backend contract:** document request/response schemas and error formats for every endpoint.
3. **Identity and authorization:** define owner/user roles, session strategy, access checks, rate limits and audit events.
4. **Persistence:** design D1 schema and migrations for users, projects, stories, characters, scenes, jobs and credit ledger.
5. **Job lifecycle:** define durable generation-job state, retries, idempotency and provider callback/polling behavior.
6. **Frontend migration:** replace direct browser-only persistence where server persistence is required, retaining backup export/import.
7. **Verification:** add unit/integration tests and a staging smoke-test checklist before any production promotion.

## 7. Not verified in this audit

- Full Worker source and its deployed version.
- Actual endpoint health and response schemas.
- Whether D1 is configured elsewhere in Cloudflare.
- Runtime authentication behavior beyond the frontend's header usage.
- Current provider account balances or billing accuracy.
- Deployment pipeline and automated test coverage.

## 8. Safety boundary

All work described here is documentation and source inspection on the development branch. No Cloudflare resource, Production Worker, production secret, or `main` branch was modified.
