# RiRi 6.0 — Database Migration and Test Plan

**Branch:** `riri-6.0-development`  
**Status:** Planning document. No migration has been executed and no database binding is assumed to exist.

## 1. Purpose

Define a safe path from the current browser-local creative data model to a server-backed RiRi 6.0 data model. This plan is based on the frontend baseline audit and the proposed schema in `DB_SCHEMA_DRAFT.md`. Exact legacy keys, payload shapes, authentication behavior, and Worker routes must be confirmed from source before implementation.

## 2. Non-negotiable environment controls

- Work only on `riri-6.0-development`.
- Do not modify `main`.
- Do not edit, bind, or deploy the Production Worker `riri-ai-backend`.
- Use a separate 6.0 Worker and separate development resources when implementation begins.
- Never commit credentials, access codes, tokens, private keys, or production configuration values.
- Do not run destructive migrations against any shared or production database.

## 3. Pre-implementation discovery checklist

- [ ] Locate the actual Worker source and deployment configuration.
- [ ] Verify the real authentication and authorization implementation.
- [ ] Inventory all browser `localStorage` keys and their exact data shapes.
- [ ] Inspect Music Studio IndexedDB database name, object stores, indexes, and record shapes.
- [ ] Confirm the selected database and development binding (D1 is only a proposal).
- [ ] Confirm media object storage and development bucket (R2 is only a proposal).
- [ ] Confirm identity provider and owner bootstrap process.
- [ ] Confirm user export, deletion, retention, and audit policies.
- [ ] Review schema draft against real feature requirements and source data.

Do not write executable migrations until these checks are complete.

## 4. Migration stages

### Stage A — Establish isolated development resources

1. Create a dedicated 6.0 Worker project, not a clone that points to production resources.
2. Create a dedicated development database and media bucket if those products are selected.
3. Configure non-production bindings and secrets through the provider dashboard/secure secret workflow.
4. Add a safe environment indicator and fail closed if required development bindings are missing.
5. Verify that development requests cannot write to production resources.

**Exit criteria:** an isolation test demonstrates that development writes affect only development resources.

### Stage B — Create versioned schema migrations

1. Choose a migration naming convention such as `0001_initial_schema.sql`.
2. Add the schema only after decisions in `DB_SCHEMA_DRAFT.md` are approved.
3. Include primary keys, foreign keys, CHECK constraints, uniqueness constraints, and required indexes.
4. Add a migration history mechanism supported by the selected database tooling.
5. Test migrations on a disposable empty development database.
6. Test forward recovery and document any irreversible operation.

**Exit criteria:** clean database creation and repeatable migration status are verified in development.

### Stage C — Build and validate legacy export

1. Add an explicit export action for existing local projects and creative records.
2. Include a format version and export timestamp.
3. Export projects, stories, characters, scenes, and supported settings as structured JSON.
4. Export imported media references separately; do not embed large binary media as base64 in the relational database.
5. Validate export structure and show a clear error if records cannot be serialized.
6. Keep the original local records untouched.

**Exit criteria:** export can be downloaded, parsed, and round-tripped in tests without data loss.

### Stage D — Import into development

1. Require an authenticated development user.
2. Validate file size, format version, object shape, field types, and ownership mapping.
3. Generate server-side IDs and maintain a mapping from legacy IDs to new IDs.
4. Import related records in dependency order: projects, stories/characters, scenes, then media metadata.
5. Use a transaction where supported; otherwise use a staged import with explicit rollback/cleanup.
6. Make import idempotent using an import identifier and source record IDs.
7. Return an import report with counts and sanitized validation errors.
8. Do not delete or overwrite browser-local data after import.

**Exit criteria:** repeated import does not duplicate records, and partial failures are visible and recoverable.

### Stage E — Cut over feature by feature

Suggested order:
1. Project list and project details.
2. Stories and characters.
3. Scene Planner.
4. Media asset library.
5. Generation job history.
6. Credit ledger and provider usage views.
7. Owner audit/security views.

For each feature, keep a documented fallback/export path until server persistence has passed verification.

**Exit criteria:** each feature has ownership checks, loading/error states, pagination where needed, and verified persistence across browser sessions.

## 5. Test matrix

| Area | Test | Expected result |
|---|---|---|
| Isolation | Development request attempts production resource access | Denied; no production write |
| Authentication | Missing or invalid session | 401 or equivalent safe denial |
| Authorization | User A requests User B's project | Denied without leaking record details |
| Roles | Non-owner calls owner-only endpoint | 403 or equivalent safe denial |
| Validation | Malformed JSON or unsupported fields | Safe 4xx response |
| Projects | Create, read, update, soft-delete | Only authorized owner can access |
| Relationships | Scene references a story in another project | Rejected |
| Import | Valid export file | Correct records and relationships imported |
| Import | Same import submitted twice | No duplicate records |
| Import | Invalid or unsupported version | Rejected with actionable safe error |
| Import | Mid-import failure | No silent partial success; recoverable state/report |
| Media | Invalid MIME type or oversized upload | Rejected before storage |
| Media | User requests another user's asset | Denied |
| Jobs | Duplicate idempotency key | Same logical job/result, no duplicate charge |
| Jobs | Provider timeout/failure | Terminal or retry state recorded safely |
| Credits | Concurrent reservations | No negative or double-spent balance |
| Credits | Refund after failed job | One compensating ledger entry only |
| Audit | Security-sensitive action | Sanitized append-only audit event |
| Privacy | Logs inspected for secrets | No tokens, passwords, or authorization headers |
| Reliability | Database unavailable | Safe error; no false success response |

## 6. Credit-ledger invariants

- The ledger is the source of truth; cached balance is not authoritative.
- Define one sign convention and enforce it in code and tests.
- Every billable job has at most one effective reservation per idempotency key.
- Capture and refund operations are idempotent.
- A refund is a new compensating entry; existing ledger rows are not edited or deleted.
- Provider cost and internal RiRi credits remain separate quantities.
- Concurrent operations must be serialized or guarded by transactional balance checks.

## 7. Observability and release gates

Before a 6.0 staging release:
- Structured logs contain request IDs but no secrets.
- Metrics distinguish queued, processing, succeeded, failed, and canceled jobs.
- Import outcomes and migration versions are visible to the owner.
- Alerts cover repeated authorization failures, provider failures, and database errors.
- A staging smoke test covers login, project CRUD, generation job lifecycle, media metadata, and owner-only access.
- Backup and restore are tested before any real user data is migrated.

## 8. Definition of done

A migration is complete only when:
1. The approved schema is implemented as versioned migrations.
2. Tests pass against isolated development resources.
3. User ownership and owner-only authorization tests pass.
4. Export/import round-trip tests pass without data loss.
5. Credit-ledger invariants pass under retry and concurrency tests.
6. No production Worker, production binding, or `main` branch was modified.
7. A reviewer can reproduce the setup from documented instructions.

## 9. Current blockers

- Actual Worker source is not yet located in this repository.
- The exact browser storage keys and payload shapes still need source-level inventory.
- D1 and R2 are proposed options, not confirmed configured resources.
- Authentication provider and owner bootstrap are not confirmed.

Until these blockers are resolved, this remains a plan and must not be treated as an executable deployment checklist.
