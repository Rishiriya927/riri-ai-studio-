# RiRi 6.0 Agent Registry Schema Preflight — 2026-12-22

## Implemented

Added a read-only preflight for the `agent_registry` table:
- Reads `PRAGMA table_info(agent_registry)`.
- Checks all columns required by the registry sync helper.
- Returns a precise list of missing columns.
- Provides a fail-closed assertion helper for a future approved staging maintenance command.

## Safety

- The preflight is not exposed through HTTP and is not called during Worker startup.
- It performs no INSERT, UPDATE, DELETE, DDL, or migration.
- It has only been unit-tested against a mocked D1 interface; it has not been run against the live staging database.
- No schema changes or registry rows have been applied.

## Next gate

Before any registry sync, run this preflight against the isolated staging D1 database, review the actual returned columns, then separately review the exact upsert statements. Registry seeding remains an explicit approval-gated operation.
