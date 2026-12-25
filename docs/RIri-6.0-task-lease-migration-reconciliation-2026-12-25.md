# RiRi 6.0 Task Lease Migration Reconciliation — 2026-12-25

## Decision

`0004_task_leases.sql` is the sole canonical migration for the `agent_tasks` lease columns and indexes. `0002_agent_task_leases.sql` is retained as a numbered no-op to prevent the same DDL from running twice in fresh migration sequences.

## Read-only staging evidence

Inspected the isolated `riri6-staging-business-db` using read-only D1 queries on 2026-12-25:

- `agent_tasks` currently has no `attempt_count`, `claim_token`, or `lease_expires_at` columns.
- `idx_agent_tasks_lease_recovery` and `idx_agent_tasks_claim_token` are absent.
- The database contains no table whose name indicates a D1 migration ledger.
- The inspected `agent_tasks` schema and index list were returned with zero rows written.

The existing staging database is not empty and must not be treated as a fresh schema. The generic `0001_initial.sql` remains a blocked design draft.

## Code changes

- `0002_agent_task_leases.sql` is now a no-op with a clear supersession notice.
- `0004_task_leases.sql` remains the only source of lease DDL.
- `task-lease-migration-order.test.js` guards against reintroducing duplicate lease DDL.

## Safety and remaining verification

No migration was applied. No database rows, Worker settings, secrets, permissions, or production resources were changed.

Before applying `0004_task_leases.sql`, the owner must explicitly approve the staging migration. After approval, validate the schema with the read-only preflight and run real D1 integration tests for concurrent claims, lease expiry/recovery, and completion races. Unit tests using fake D1 bindings do not prove those concurrency semantics.
