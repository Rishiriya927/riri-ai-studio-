# RiRi 6.0 local-data inventory and owner-auth design — 2026-12-22

## Safety boundary

This document is based on read-only inspection of `index.html` on `riri-6.0-development` and the existing isolated staging D1 schema. No SQL writes, migrations, credential changes, or production Worker changes were performed.

## Complete localStorage key inventory observed

| Key | Current payload | Migration direction |
|---|---|---|
| `riri_project` | `{ name }` | `projects.name`; add explicit ownership before server APIs |
| `riri_storyText` | `{ title, text }` | `story_projects` plus a dedicated story-body field/table; do not overload `logline` |
| `riri_movieNotes` | Backup/import key observed; writer not found in scanned direct calls | Confirm whether UI still exposes movie notes before migrating |
| `riri_characters` | Array of `{ name, description, image }` | `story_characters`; move image data URLs to object storage and save asset/object key |
| `riri_scenes` | Array of `{ number, description, dialogue }` | `story_scenes.scene_json` plus positive integer sequence |
| `riri_narrator_description` | Plain string | Project-scoped settings or voice-profile data; avoid global cross-project leakage |
| `riri_shayari_library` | Up to 100 items: title, language, style, duration, topic, visual, text, savedAt | Add a shayari/library entity or use a documented project content JSON model |
| `riri_music_song` | Song brief object: title, language, type, mood, vocals, mode, duration, brief, prompt, savedAt | Music project/creative brief entity |
| `riri_music_album` | Album name, tracks array, savedAt | Music album/track entity |
| `riri_music_lyrics_parts` | Array of songTitle, partNumber, role, lyrics, wordCount, updatedAt | Lyrics parts entity with uniqueness on song + part |
| IndexedDB `RiRiMusicLibrary` / object store `tracks` | Imported audio metadata and Blob | Object storage for media bytes; D1 metadata in `media_assets` |

The backup export/import currently includes only project, story, movie notes, characters and scenes. It does not include narrator profile, shayari, music briefs, album, lyrics parts, or the IndexedDB audio library. A future migration must not imply that the current backup covers all user content.

## Owner authentication: proposed first-version design

### Goals

- Single-owner access initially; no public user registration.
- All owner-only APIs require a server-verified session.
- Session bearer tokens are high-entropy random values; only SHA-256 digests are stored in `owner_sessions.token_digest`.
- Session expiry and revocation are enforced on every protected request.
- Never store raw passwords, session tokens, or provider API keys in D1 or browser localStorage.
- Audit login success/failure, session revocation, project create/update, and sensitive owner actions without recording secrets.

### Proposed bootstrap and login

1. Provision a one-time `OWNER_BOOTSTRAP_SECRET` as a Cloudflare Worker secret (never commit it).
2. A one-time bootstrap endpoint accepts the bootstrap secret over HTTPS, creates the initial owner credential record, and permanently disables bootstrap after successful setup.
3. Store a salted password verifier using Web Crypto PBKDF2-HMAC-SHA-256 with a strong iteration count and per-owner random salt. Enforce rate limits and generic login errors. (Argon2id is preferable if a vetted implementation is available; do not hand-roll cryptography.)
4. On login, verify the password, create a cryptographically random session token, store only its SHA-256 digest plus created/expiry fields in `owner_sessions`, and return the raw token only once in a Secure, HttpOnly, SameSite cookie.
5. On each protected request, hash the cookie token, find a matching unrevoked unexpired session, and authorize the owner. Logout sets `revoked_at` and clears the cookie.
6. Add MFA before enabling remote social publishing, credit adjustments, provider-secret management, or other high-impact owner actions.

### Schema additions to review before migration

- `owner_accounts`: stable owner ID, password salt/verifier, credential version, created/updated timestamps, disabled timestamp, bootstrap-completed marker. Do not store raw credentials.
- Ownership for projects: add an owner reference (or a separate `project_owners` relation) with an index and an explicit migration/backfill policy. Existing `projects` currently has no owner column; do not infer owner from client input.
- Optional login attempt/rate-limit records if Cloudflare rate limiting or Durable Objects are not used.

These are design proposals only. They are not yet SQL and must be checked against actual row counts, deployment settings, cookie domain/origin, and account recovery requirements before implementation.

## Project API contract proposal (not implemented)

- `POST /api/v1/projects`: authenticated owner only; validate name/description; server assigns project ID and owner ID; write audit event.
- `GET /api/v1/projects`: authenticated owner only; return only projects owned by the session owner.
- `GET /api/v1/projects/:id`: enforce owner filter in SQL, not only in application memory.
- `PATCH /api/v1/projects/:id`: validate allowed fields and update timestamp; enforce owner filter and audit.
- `DELETE /api/v1/projects/:id`: defer until retention/cascade policy is defined; do not expose initially.

Every endpoint must use parameterized SQL, strict JSON/body size limits, CORS allowlisting for the real 6.0 frontend origin, CSRF protection for cookie-authenticated mutations, and structured error responses. The current preview Worker is health-only; these routes are not deployed.

## Open decisions before implementation

- Confirm the final 6.0 frontend hosting origin and cookie strategy.
- Decide owner credential recovery and MFA approach.
- Decide whether ownership uses a project column or join table.
- Inspect staging row counts and any pre-existing owner/project records before choosing a backfill.
- Decide storage provider/bucket for imported character images and audio.
- Define story body, shayari, music brief, album, and lyrics data models.

## Current state

The next safe engineering step is to turn the above design into reviewed schema/API tests. Do not apply a migration or connect the existing 5.0 frontend to the preview API yet.
