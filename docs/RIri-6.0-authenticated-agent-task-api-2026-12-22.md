# RiRi 6.0 Authenticated Agent Task API — 2026-12-22

## Added on riri-6.0-development

- `POST /api/agents/tasks`: requires a valid owner session, validates the task contract, scopes the idempotency key to the authenticated owner, and enqueues a task through the D1 queue repository.
- `GET /api/agents/tasks/:taskId`: returns task/workflow status only when the authenticated owner has a matching `agent_task_queued` audit record.
- Project-bound tasks require an owner/editor relationship in the additive `project_owners` mapping.
- Task submission requires the exact configured dashboard Origin; missing and untrusted origins are rejected before queue writes.
- JSON request bodies are streamed and capped before parsing to prevent unbounded body buffering.
- Missing project authorization schema or D1 faults fail closed with service unavailable; no fallback to unauthenticated access exists.
- The API does not expose the internal QA dispatcher, lease recovery, arbitrary agent execution, or model/provider calls.

## Migration draft

`migrations/0003_project_owners.sql` adds a separate ownership mapping because the existing `projects` table has no `owner_id` column. It is review-only and has not been applied. No existing projects are assigned an owner by this migration.

## Important current limitation

The task API is code-complete as an authenticated queue boundary, but the existing `agent_registry` table has not been seeded/enabled. Until approved registry seeding is implemented and staging is configured, task submission can return `agent_not_enabled`. The QA model adapter is analysis-only; no agent is yet autonomously dispatched by this API.

## Safety and rollout

- No D1 schema or data writes were performed.
- No migration was applied.
- No preview or production Worker was deployed.
- No credentials or secrets were created.
- Latest unit-test run: 67/67 passed, including strict Origin enforcement and bounded request-body coverage.
- Do not enable task routes in production. First review the additive ownership migration, test against an isolated D1 staging copy, seed only approved agent specifications, and run real D1 authorization/idempotency tests.
- RiRi 5.0 production remains untouched.
