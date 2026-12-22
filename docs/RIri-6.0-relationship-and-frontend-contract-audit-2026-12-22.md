# RiRi 6.0 relationship and frontend data-contract audit — 2026-12-22

## Safety

This is a read-only audit of the isolated RiRi 6.0 staging D1 database and the current frontend file on branch `riri-6.0-development`. No database writes or migrations were run. No production Worker or `main` branch changes were made.

## Foreign-key relationship inventory

The 20 application tables have these declared foreign-key relationships:

- `agent_tasks.project_id -> projects.id`
- `approvals.task_id -> agent_tasks.id`
- `approval_events.approval_id -> approvals.id`
- `audio_voice_selections.project_id -> projects.id` (ON DELETE CASCADE)
- `media_assets.task_id -> agent_tasks.id`
- `media_assets.project_id -> projects.id`
- `movie_timelines.project_id -> projects.id`
- `movie_timeline_tracks.asset_id -> media_assets.id`
- `movie_timeline_tracks.timeline_id -> movie_timelines.id` (ON DELETE CASCADE)
- `provider_usage.task_id -> agent_tasks.id`
- `story_projects.project_id -> projects.id`
- `story_characters.story_project_id -> story_projects.id` (ON DELETE CASCADE)
- `story_scenes.story_project_id -> story_projects.id` (ON DELETE CASCADE)
- `workflow_runs.task_id -> agent_tasks.id`
- `workflow_runs.project_id -> projects.id`

The remaining tables have no declared foreign keys: `agent_registry`, `audit_logs`, `channels`, `clients`, `credit_ledger`, `owner_sessions`, and `projects`.

## Existing indexes and constraints observed

- Agent tasks: status/created index.
- Approvals: status/requested index; approval events: approval_id/created index.
- Audio voice selections: project_id/language index and UNIQUE(project_id, language).
- Audit logs: created_at index.
- Channels: platform/status index.
- Clients: status/created index.
- Credit ledger: account_id/created index and a partial unique reference index across account/reference type/reference id/entry type.
- Media assets: project_id/created index; object_key is UNIQUE.
- Timeline tracks: timeline_id/start_ms index; track IDs are unique within timeline in addition to the primary key.
- Owner sessions: owner_id/expires_at index; token_digest is UNIQUE.
- Provider usage: provider/created and task_id/created indexes, plus a partial unique provider_request_id/operation index.
- Story scenes: story_project_id/sequence index and UNIQUE(story_project_id, sequence).
- Workflow runs: status/created index and UNIQUE(idempotency_key).

## Frontend data contract observed

The current `index.html` on `riri-6.0-development` still displays the product as RiRi AI Studio 5.0. Its browser-local persistence helpers use JSON in localStorage.

- `riri_project`: object `{ name }`.
- `riri_storyText`: object `{ title, text }` (saved by the generic story save function using the text field ID).
- `riri_characters`: array of `{ name, description, image }`; image is stored as a data URL when a reference image is selected.
- `riri_scenes`: array of `{ number, description, dialogue }`.
- `riri_narrator_description`: a plain string.
- Other modules also use the shared `read`/`write` helpers; their complete keys and payloads need a separate inventory before migrating all settings and music/lyrics state.

The frontend currently has a backend URL input whose default value is the RiRi 5.0 production Worker URL. That must not be used for RiRi 6.0. The current project/story/character/scene save actions write to localStorage, not D1.

## Design implications

1. The existing schema can represent projects and story entities, but the current frontend payloads are smaller/different:
   - Project name can map to `projects.name`; no owner column exists.
   - Story title/text need an explicit mapping to `story_projects.title/logline/language/target_audience` or a separately designed story-body field. Do not silently stuff an entire story into logline.
   - Scene number/description/dialogue can be represented inside `story_scenes.scene_json`, with a numeric sequence policy to be defined; the existing sequence column is INTEGER and must be positive/unique per story project.
   - Character name/description/image can map to `story_characters`, but image data URLs should not be stored directly in D1. Store media in an object store and persist a private object key/asset reference.
2. Owner/project authorization is not yet represented by a project-owner relation. Do not expose project endpoints until an explicit ownership strategy is designed and enforced.
3. Existing `owner_sessions` supports digest-based tokens, expiry, revocation and an MFA flag, but this audit does not establish a complete login/credential bootstrap flow.
4. Use existing FK and idempotency constraints in future API operations. Do not add parallel tables for existing concepts.

## Next safe steps

- Finish inventory of all localStorage keys and module payloads (especially music/lyrics/settings) before migration.
- Decide how single-owner authorization is bound to projects without breaking existing foreign keys or creating an insecure implicit owner.
- Define an explicit story body representation and media object-storage plan.
- Draft additive migrations and API tests only after those decisions; keep migration application blocked until reviewed.
