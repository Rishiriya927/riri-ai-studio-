# RiRi 6.0 Agent Task Lease and Recovery Design — 2026-12-22

## Added on development branch

- `workers/preview/migrations/0002_agent_task_leases.sql` is a review-only additive D1 migration draft.
- Adds nullable `claim_token`, nullable `lease_expires_at`, and non-negative `attempt_count` (default 0) to `agent_tasks`.
- Adds an index for status/lease/attempt recovery scans.
- `workers/preview/src/agents/task-lease.js` defines a 2-minute default lease, a maximum of 3 attempts, unique opaque claim tokens, and pure recovery eligibility checks.
- Unit tests cover lease creation, invalid input, expiry, and retry ceiling.

## Safety boundary

The migration has **not** been applied. No D1 writes or schema changes were made. The current QA dispatcher still uses the existing queued-to-running claim and does not yet depend on these new columns. This keeps the currently tested dispatcher compatible with the existing staging schema.

Before enabling automatic recovery:
1. Review the additive migration against the live staging schema again.
2. Obtain explicit approval to apply this migration to the isolated staging database.
3. Implement conditional lease claim and token-guarded completion/recovery in the dispatcher.
4. Test concurrent claims, expired leases, retry exhaustion, and stale worker completion.
5. Keep the HTTP dispatcher route disabled until owner authentication and project authorization are complete.

No production Worker, production database, or RiRi 5.0 resource was changed.
