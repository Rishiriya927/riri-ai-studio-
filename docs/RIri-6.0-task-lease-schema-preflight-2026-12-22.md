# RiRi 6.0 Task Lease Schema Preflight — 2026-12-22

## Scope

Added a read-only schema preflight for the optional `0002_agent_task_leases.sql` migration. It inspects the existing `agent_tasks` table and the expected recovery index without applying DDL or changing rows.

## Checks

The preflight verifies:
- `claim_token`, `lease_expires_at`, and `attempt_count` columns exist.
- `idx_agent_tasks_lease_recovery` exists.
- The index columns are exactly ordered as `status, lease_expires_at, attempt_count`.

The helper fails closed with `task_lease_schema_incompatible` if any requirement is missing or differs. Tests cover a compatible schema, a missing column, missing index, incorrect index order, bounded error behavior, and missing DB binding.

## Current staging status

The prior read-only D1 audit found that all three lease columns are absent. Therefore this preflight is expected to report incompatible until the migration is explicitly approved and applied. No staging or production migration was run as part of this work.

## Important limitation

These are deterministic unit tests using a D1-shaped fake binding. They are not a live SQLite/D1 integration test and do not prove D1 transaction/concurrency semantics. Before enabling the dispatcher, run the migration against a disposable local/staging database, verify the resulting PRAGMAs, and add real integration coverage for concurrent claim, recovery, and completion races.

## Safety gate

Do not expose the dispatcher or recovery helper as public routes. Keep all seven agent registry rows disabled until migration review, real D1 integration tests, owner authorization, and operational controls are complete.
