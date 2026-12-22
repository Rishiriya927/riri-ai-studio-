# RiRi 6.0 Lease-Fenced QA Dispatcher — 2026-12-22

## Added

- `workers/preview/src/agents/qa-lease-dispatcher.js` implements a second, lease-aware QA execution path.
- It is separate from the existing schema-compatible dispatcher and is not imported by the Worker router.
- It claims only queued QA tasks with a queued workflow, assigns an opaque claim token, expiry timestamp, and increments the attempt counter.
- Model execution is skipped when the conditional claim does not win.
- Completion and failure updates are fenced by the claim token and unexpired lease, preventing an old worker from overwriting a newer claim.
- Provider error messages are normalized before storage.
- Tests cover invalid identity, claim contention, successful execution, stale completion, provider errors, and expired-lease failure handling.

## Migration dependency

This module requires the additive columns in `migrations/0002_agent_task_leases.sql`. That migration is a draft only and has **not** been applied. Do not route requests to this module or deploy it as an active execution path until the isolated staging migration is explicitly approved and applied.

## Remaining work

- Implement a controlled expired-lease recovery worker (requeue below retry ceiling; mark terminal failure at the ceiling), with matching workflow state updates and audit records.
- Add real D1 integration tests against a disposable database/schema matching the staging database.
- Complete owner login, CSRF/origin checks, and project authorization before exposing any task API.
- Verify a real Workers AI inference only after deployment is approved.

No staging D1 writes, schema changes, live AI inference, deployment, or RiRi 5.0 production changes were performed.
