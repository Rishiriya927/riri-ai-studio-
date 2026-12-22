# RiRi 6.0 staging schema compatibility audit — 2026-12-22

## Scope and safety

Read-only inspection of the existing D1 database bound to the isolated `riri6-api-preview` Worker. No SQL writes, migrations, data updates, or production changes were made.

The database already contains 20 application tables plus Cloudflare's internal `_cf_KV` table. Treat this as an existing schema, not an empty database. The earlier generic migration draft remains blocked and must not be applied.

## Confirmed core schema

| Area | Existing tables | Important shape |
|---|---|---|
| Projects | `projects` | `id, name, description, status, created_at, updated_at`; no owner column |
| Story | `story_projects`, `story_scenes`, `story_characters` | Story projects link to projects; scenes and characters link to story_projects |
| Owner security | `owner_sessions`, `audit_logs` | Sessions store unique token digests, expiry, revocation and MFA flag; audit log records actor/action/target |
| Agents | `agent_registry`, `agent_tasks`, `workflow_runs` | Agent task and workflow lifecycle/status fields exist |
| Approvals | `approvals`, `approval_events` | Pending/approved/rejected/expired states and event history |
| Media/editing | `media_assets`, `movie_timelines`, `movie_timeline_tracks` | Asset object keys, timeline duration and timed audio/subtitle/media tracks |
| Audio | `audio_voice_selections` | Unique project/language voice selection; Hindi/English and male/female constraints |
| Business/social | `clients`, `channels` | Client pipeline and platform channel connection state |
| Credits/providers | `credit_ledger`, `provider_usage` | Ledger entries and provider cost/usage records with idempotency indexes |

## Compatibility findings

1. The existing `projects` table has no `owner_user_id`. Any code or migration assuming that column will fail. Ownership must be designed explicitly before protected project APIs are implemented.
2. Story data is normalized under `story_projects`, `story_scenes`, and `story_characters`; do not create duplicate story tables without a proven gap.
3. `owner_sessions` already supports hashed-token session records and revocation/MFA state. The authentication design should reuse or deliberately extend this model after inspecting all constraints and current application code.
4. Approvals, agent tasks, workflow runs, media assets, timeline tracks, voice selections, credit ledger and provider usage already have substantial schema coverage. Route implementations should map to these tables rather than introducing parallel structures.
5. Several relationships are foreign-key-backed and some tables have unique/idempotency indexes. Future migrations must preserve those constraints and be additive/reversible where possible.

## Current limitations / open checks

- This pass inspected table definitions and selected core table columns. It did not yet complete a full foreign-key/index audit for every table or inspect row contents.
- The frontend `index.html` on `riri-6.0-development` still labels itself RiRi AI Studio 5.0 and its AI Generation field defaults to the production Worker URL. Do not use that field for 6.0 until the UI is migrated to the isolated preview API.
- Existing browser-local project/story/scene/character saves are not yet connected to the D1 schema.
- The deployed preview Worker is an isolated health-only API. Its external HTTP response still needs runtime verification before calling the endpoint fully tested.
- No migration is approved by this audit.

## Next implementation sequence

1. Complete foreign-key and index inspection across all 20 application tables.
2. Inspect the frontend's exact localStorage object shapes and all API request/response payloads.
3. Map those payloads to the existing tables and identify only genuine schema gaps.
4. Write a migration plan and tests; do not apply it until reviewed against the live staging schema.
5. Implement owner authentication and project/story persistence only in the isolated preview Worker, with audit logging and authorization checks.
