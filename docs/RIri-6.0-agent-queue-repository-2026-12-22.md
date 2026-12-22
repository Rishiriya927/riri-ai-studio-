# RiRi 6.0 Agent Queue Repository — 2026-12-22

## Implemented

- Added `workers/preview/src/agents/task-queue.js`, a D1 queue repository helper.
- It requires a server-verified actor ID; missing actor is rejected.
- It checks that the agent is registered and enabled in `agent_registry`.
- For project-scoped tasks it now fails closed unless a project authorization callback is supplied and confirms ownership.
- It uses parameterized SQL and a single D1 `batch()` for task, workflow, and audit inserts.
- It relies on the existing unique `workflow_runs.idempotency_key` constraint to deduplicate repeated submissions.
- On idempotency collision it returns the existing workflow/task identifiers instead of creating a duplicate.
- Added unit tests for queue behavior and a GitHub Actions workflow to run the preview Worker tests with Node.js 22.

## Important limits

- This is a queue repository helper, not an exposed HTTP endpoint.
- It must only be called after the future owner-session middleware has verified the caller.
- The project authorization callback must be implemented against the approved ownership model; the helper now fails closed if a project ID is supplied without that callback.
- Agent registry rows are not yet seeded; all agent entries must remain disabled until model/provider configuration, owner approval, and runtime tests are complete.
- No D1 writes, registry seeding, model calls, background execution, or Worker deployment were performed.
- The newly committed tests have not yet been observed passing in GitHub Actions; report their result only after the workflow completes.

## Existing-schema compatibility

The repository helper uses the actual inspected D1 schema:
- `agent_tasks`: `id, project_id, agent_id, objective, status, currency`
- `workflow_runs`: `id, project_id, task_id, workflow_type, status, idempotency_key, input_json`
- `audit_logs`: `id, actor_id, action, target_type, target_id, detail_json`

The `workflow_runs.idempotency_key` column already has a unique constraint. The helper does not assume an idempotency column exists on `agent_tasks`.

## Next

Implement and test owner authentication/session verification, the project ownership query, and then a protected task intake route. Only after that should a dispatcher and AI provider adapter be enabled.
