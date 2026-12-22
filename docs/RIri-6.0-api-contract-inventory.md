# RiRi 6.0 Backend API Contract Inventory

## Scope

This inventory was prepared by read-only inspection of the deployed RiRi 5.0 Worker source and the RiRi 6.0 development-branch frontend. It is a migration reference only. Do not modify or redeploy the production Worker as part of RiRi 6.0.

## Current production Worker configuration observed

- Worker: `riri-ai-backend`
- Current deployment: 100% traffic on one active version (observed 2026-12-22).
- Worker entry URL: `https://riri-ai-backend.udaandigitalstudio533.workers.dev`
- Bindings observed: Workers AI binding `AI`; KV binding `RIRI_DB`.
- Provider integrations in source: Magic Hour for video/account calls; ElevenLabs for audio.
- Current image model constant: `@cf/black-forest-labs/flux-1-schnell`.
- Current video model constant: `ltx-2.5`.

No secret values are recorded here.

## Existing route contract

All successful JSON responses use an `ok: true` marker. Error responses generally use `ok: false` and an `error` string. The current frontend helper sends `X-Studio-Pass` for studio routes and expects JSON.

| Method | Route | Authentication | Request fields | Response fields used by frontend |
|---|---|---|---|---|
| GET | `/health` | Public | — | `ok`, service/configuration flags |
| GET | `/api/magichour-account` | Studio | — | `credits`, `tier` |
| POST | `/api/image` | Studio | `promptText`, optional `ratio`, `duration` | `imageDataUrl`, `model` |
| POST | `/api/video` | Studio | `promptText`, `duration` (5 or 10), `image` (PNG/JPEG/WebP data URL) | `projectId`, `status`, `creditsCharged`, `duration` |
| GET | `/api/video/status?id=...` | Studio | Query `id` | `status`, `videoUrl`, `duration`, `creditsCharged`, `error` |
| POST | `/api/audio` | Studio | `text`, `character`, `voiceId`, `speakingRate` | `audioDataUrl` (or legacy `audioUrl` accepted by UI), `provider`, `format` |
| GET | `/api/owner/summary` | Owner | — | `date`, `todayGenerationRequests`, `recentEventCounts`, `recentEvents` |
| GET | `/api/owner/events` | Owner | — | `events` |
| GET | `/api/owner/baxter-wallet` | Owner | — | `wallet`, `generationCount`, `successfulJobs`, `failedJobs`, `totalProviderCostINR`, `entries` |
| POST | `/api/owner/baxter-wallet/record` | Owner | `type`, `status`, `provider`, `providerCostINR`, `description` | `entry`, `creditsDeducted` |

## Important implementation details from current source

- Studio routes currently use the `X-Studio-Pass` request header. Owner routes use `X-Owner-Pass`.
- The Worker currently compares supplied pass strings directly with configured secrets. This is a legacy mechanism, not a recommended design for the new 6.0 authentication system.
- Current CORS allows the GitHub Pages origin `https://rishiriya927.github.io`. RiRi 6.0 must use an explicit 6.0 preview/production origin allowlist.
- Current security events and wallet ledger are stored as JSON values in KV. KV is not a transactional relational database; concurrent read-modify-write ledger updates can race.
- Current usage metric counts successful generation requests, not provider credits.
- Video generation currently uses Magic Hour image-to-video, accepts 5- or 10-second duration, and sends `480p` resolution to the provider.
- Audio generation uses ElevenLabs multilingual TTS. In current backend source, the configured voice selection is based on character-specific server secrets or the default voice. Frontend-sent `voiceId` and `speakingRate` are not used by the current Worker implementation.
- Image generation uses Workers AI and returns a base64 data URL.
- The current `/api/owner/baxter-wallet/record` endpoint stores owner-entered production cost/job records; it is not a provider billing ledger.

## RiRi 6.0 migration requirements

1. Implement a new Worker under a distinct 6.0 name and separate bindings/secrets. Never reuse or edit the production Worker.
2. Preserve compatible route shapes initially where that reduces frontend migration risk, but version the API deliberately before public release.
3. Replace shared pass-header authentication with a proper session/token design, secure password handling, expiry, rate limiting, and per-route authorization.
4. Add strict request schema validation, size limits, provider timeouts, safe error mapping, and idempotency for billable generation requests.
5. Use a persistence system with explicit schema/migrations and concurrency-safe ledger writes. Keep KV for cache/config-like use, not relational transactions.
6. Keep all provider credentials server-side. Do not expose secret values in frontend, logs, Git history, or API responses.
7. Keep owner audit events separate from user-visible project data; minimize sensitive data in logs.
8. Add contract tests for every route above, including unauthorized, invalid payload, provider failure, and successful response cases.
9. Add integration tests proving the 6.0 frontend talks only to the 6.0 Worker.
10. Do not claim that 6.0 has server-side project persistence, native music generation, or finished MP4 assembly until each is implemented and verified.

## Verification source

- Production Worker source was fetched read-only from Cloudflare Workers API on 2026-12-22.
- Frontend call sites were inspected in `index.html` on `riri-6.0-development`.
- This document describes the inspected baseline; it does not certify the provider accounts, secrets, or live generation paths as currently operational.
