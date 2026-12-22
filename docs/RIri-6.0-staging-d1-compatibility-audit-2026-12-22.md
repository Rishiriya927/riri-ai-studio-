# RiRi 6.0 Staging D1 Compatibility Audit — 2026-12-22

## Scope and safety

Read-only inspection of staging database `riri6-staging-business-db` (`a562212b-0b2e-4dea-94df-1f6f6133007d`) using Cloudflare D1 query API. No SQL writes, DDL, migrations, or deployment were performed.

## Observed staging schema

Relevant tables present: `agent_registry`, `agent_tasks`, `workflow_runs`, `audit_logs`, and `owner_sessions`. No `project_owners` table exists in the observed schema. The database also contains the broader app tables including projects, story_projects, story_scenes, story_characters, media_assets, approvals, channels, provider_usage, credit_ledger and movie timeline tables.

Point-in-time row counts:
- `agent_registry`: 7
- `agent_tasks`: 0
- `workflow_runs`: 0
- `audit_logs`: 0
- `owner_sessions`: 0

All seven registry rows had previously been inserted with `enabled=0`; this audit did not change them.

## Confirmed compatibility issue and source fix

The existing `owner_sessions` schema declares `created_at`, `expires_at`, and `revoked_at` as INTEGER. The application previously inserted ISO-8601 strings and compared ISO strings in session lookups. That did not match the established schema contract.

Source changes on `riri-6.0-development` now persist and compare Unix epoch milliseconds (integers), while the API response continues to serialize expiry as ISO-8601. Added a unit test asserting integer persistence and the expected session duration.

## Other observed queue constraints

- `agent_tasks` has no `claim_token`, `lease_expires_at`, or `attempt_count` columns at the time of inspection. Lease migration `0002_agent_task_leases.sql` remains review-only and must not be applied without approval.
- `project_owners` is absent. Project-scoped task submission is therefore not ready; current code fails closed when its ownership lookup cannot run. Migration `0003_project_owners.sql` remains unapplied and requires a schema-compatible review.
- `workflow_runs.idempotency_key` has a unique constraint, and the observed schema includes the columns used by the current task queue insert.
- `agent_tasks` includes `currency` and the current task queue insert references it.
- Foreign keys observed: `agent_tasks.project_id -> projects.id`; `workflow_runs.task_id -> agent_tasks.id`; `workflow_runs.project_id -> projects.id`. `audit_logs` and `owner_sessions` had no foreign keys in the inspected schema.

## Readiness conclusion

The owner-session timestamp mismatch has been corrected in source and is awaiting CI confirmation. The queue cannot be considered D1 integration-ready until the missing project ownership and lease schema are reconciled through reviewed, additive migrations and integration tests. No agent execution is enabled. No D1 migration or deployment was performed.

## Next safe steps

1. Confirm CI for the owner-session timestamp compatibility fix.
2. Design a forward-only additive migration for project ownership against the actual `projects` schema; do not apply it yet.
3. Review lease migration compatibility against current table constraints and test it in an isolated disposable database before any staging application.
4. Keep all agent registry entries disabled until security, schema and dispatcher gates pass.
