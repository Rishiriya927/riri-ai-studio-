# RiRi 6.0 Project Ownership Migration Plan — 2026-12-22

## Decision

Keep `0003_project_owners.sql` as a review-only migration. Do not apply it to staging or production yet. The live staging schema inspection confirms `projects.id` is the parent key and there is currently no `project_owners` table. A separate mapping table is the compatible approach because `projects` has no owner column.

## Proposed data model

The existing draft creates `project_owners` with:
- text primary key `id`
- `project_id` referencing `projects(id)` with cascade on project deletion
- `owner_id` text
- role constrained to `owner`, `editor`, or `viewer`
- unique pair `(project_id, owner_id)`
- index `(owner_id, project_id)`

The current task API authorizes `owner` and `editor` roles only. A `viewer` may be represented in the mapping table but must not submit modifying tasks.

## Required pre-apply checks

1. Re-run read-only `PRAGMA table_info(projects)` and confirm `id` remains the primary key.
2. Confirm `project_owners` is absent. If present, stop and inspect rather than using `IF NOT EXISTS` to mask drift.
3. Confirm there are no existing project ownership records elsewhere that require a deterministic backfill. Do not infer ownership from project names, audit text, or localStorage.
4. Review the foreign-key behavior and ensure the D1 environment enforces the expected constraints.
5. Apply only to the isolated staging database after explicit user approval. Never apply to production.
6. Verify table columns, unique index, owner/project index, and foreign key using read-only PRAGMAs after an approved application.
7. Keep agent registry rows disabled until project authorization integration tests pass against D1.

## Source preflight

Added `project-ownership-schema-check.js` and unit tests. The preflight is read-only: it inspects `projects` and `project_owners` columns and requires `projects.id` to be a primary key. It does not run migrations or write rows. On the currently observed staging schema it is expected to report that `project_owners` is not yet applied.

## Integration-test plan after approval

Use an isolated disposable D1 database or a local D1 test database first:
- owner role permits task enqueue for its project;
- editor role permits task enqueue;
- viewer role is denied;
- unrelated owner receives not-found/denied behavior without leaking project existence;
- duplicate project-owner pair is rejected;
- deleting a project cascades ownership rows only if that behavior is explicitly accepted;
- a failed authorization lookup produces no task, workflow, or audit writes.

## Current state

No migration has been applied. No ownership rows were created or backfilled. The preflight and tests are source-only and require CI confirmation. The live staging table remains absent until separately approved.
