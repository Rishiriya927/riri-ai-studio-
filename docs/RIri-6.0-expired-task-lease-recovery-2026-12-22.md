# RiRi 6.0 Expired Task Lease Recovery — 2026-12-22

## Implemented on development branch

- Added `workers/preview/src/agents/task-lease-recovery.js`.
- Recovery scans a bounded number of expired `running` tasks.
- Each update is conditional on the same task ID, claim token, running status, and expired lease timestamp.
- Tasks below the 3-attempt ceiling are returned to `queued`; their workflow is requeued and lease fields are cleared.
- Tasks at the attempt ceiling are marked `failed` with the normalized code `lease_attempt_limit_reached`.
- Every successful recovery transition writes an audit record.
- If another worker changed the claim, recovery reports `claim_lost` and does not overwrite it.

## Tests

- Requeue below retry ceiling.
- Terminal failure at retry ceiling.
- Stale claim cannot be overwritten.
- Bounded scan limit and empty queue.
- Invalid clock and missing binding.

## Safety boundaries

- The helper is not imported into the Worker router and has no public endpoint.
- It requires the additive columns in `migrations/0002_agent_task_leases.sql`.
- The migration is still a draft and has not been applied.
- No scheduled trigger, database writes, deployment, or live model inference was enabled.
- Before use: approve and apply the migration to isolated staging, run real D1 integration/concurrency tests, and invoke recovery only from a trusted scheduled/internal trigger.
- Owner authentication and project authorization remain prerequisites for external task submission/status APIs.
- RiRi 5.0 production resources remain untouched.
