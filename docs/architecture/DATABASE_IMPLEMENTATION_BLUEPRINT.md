# RiRi 6.0 — Database Implementation Blueprint

**Branch:** `riri-6.0-development`  
**Status:** Implementation blueprint only. No database has been created, migrated, bound, or populated by this document.

## 1. Goals and design principles

The database is the authoritative store for structured RiRi 6.0 state. It should support multi-project creative production, agent workflows, generation jobs, media metadata, identity/authorization, credits, provider usage, audit, and backup tracking.

Principles:
- Relational integrity for core business records.
- Explicit user and project ownership.
- Stable IDs and UTC timestamps.
- Versioned, forward-only migrations with tested rollback/recovery plans.
- Append-only financial ledger.
- Idempotent job and event processing.
- Store media bytes in object storage; keep metadata and object keys in the database.
- Never store provider secrets in database rows.
- Keep development and production databases fully isolated.

## 2. Proposed database engine

A relational SQL database is recommended. SQLite-compatible SQL (for example, a managed SQLite/D1-style service) may fit a lightweight Worker architecture, but the actual engine must be selected only after inspecting the real Worker runtime, existing bindings, transaction behavior, size limits, and deployment environment.

Do not assume that a database binding currently exists.

## 3. Entity relationship overview

```mermaid
erDiagram
  USERS ||--o{ PROJECTS : owns
  USERS ||--o{ PROJECT_MEMBERS : participates
  PROJECTS ||--o{ PROJECT_MEMBERS : has
  PROJECTS ||--o{ STORIES : contains
  PROJECTS ||--o{ CHARACTERS : contains
  PROJECTS ||--o{ SCENES : contains
  PROJECTS ||--o{ WORKFLOW_RUNS : executes
  WORKFLOW_DEFINITIONS ||--o{ WORKFLOW_RUNS : instantiates
  WORKFLOW_RUNS ||--o{ WORKFLOW_STEPS : contains
  PROJECTS ||--o{ GENERATION_JOBS : requests
  USERS ||--o{ GENERATION_JOBS : submits
  GENERATION_JOBS ||--o{ MEDIA_ASSETS : produces
  PROJECTS ||--o{ MEDIA_ASSETS : owns
  USERS ||--o{ CREDIT_ACCOUNTS : owns
  CREDIT_ACCOUNTS ||--o{ CREDIT_LEDGER : records
  GENERATION_JOBS ||--o{ PROVIDER_USAGE : incurs
  USERS ||--o{ AUDIT_EVENTS : triggers
```

This is a conceptual relationship diagram; exact cardinalities and deletion behavior must be confirmed during implementation.

## 4. Table catalogue

### Identity and access

**users**
- `id` primary key
- `external_subject` unique nullable, from verified identity provider
- `email_normalized` nullable; unique only where identity policy permits
- `display_name`
- `status` (pending, active, suspended, closed)
- `created_at`, `updated_at`

Do not store plaintext passwords. If an external identity provider is used, persist only the identifiers and minimal profile data needed.

**user_roles**
- `user_id`, `role` composite primary key
- `granted_by_user_id`
- `created_at`

Role changes must be audited. Role values are server-controlled, never accepted from browser payloads.

**sessions** (only if the chosen auth model requires local session persistence)
- `id`, `user_id`, `token_hash`, `expires_at`, `revoked_at`, `created_at`
- Store only a cryptographic token hash, not a raw session token.

**projects**
- `id`, `owner_user_id`, `name`, `description`, `status`, `settings_json`, `created_at`, `updated_at`

**project_members**
- `project_id`, `user_id`, `role`, `status`, `invited_by_user_id`, `created_at`, `updated_at`
- Composite unique constraint on project/user.

### Creative production

**stories**
- `id`, `project_id`, `title`, `language_code`, `body`, `version`, `created_by_user_id`, `created_at`, `updated_at`

**characters**
- `id`, `project_id`, `name`, `description`, `visual_asset_id` nullable, `attributes_json`, `created_at`, `updated_at`

**scenes**
- `id`, `project_id`, `story_id` nullable, `scene_number`, `title`, `description`, `dialogue`, `status`, `created_at`, `updated_at`
- Unique constraint on project/story/scene number where supported.

**creative_documents**
- `id`, `project_id`, `document_type`, `title`, `language_code`, `content_json`, `version`, `created_at`, `updated_at`
- Can hold structured shayari, lyrics, music briefs, and production notes after their schemas are finalized. Avoid an unvalidated catch-all for records that need stronger relational structure.

### Agents and workflows

**agent_definitions**
- `id`, `name`, `version`, `status`, `config_json`, `created_at`, `updated_at`

**workflow_definitions**
- `id`, `name`, `version`, `status`, `definition_json`, `created_at`, `updated_at`

**workflow_runs**
- `id`, `workflow_definition_id`, `project_id`, `requested_by_user_id`, `status`, `input_json`, `result_json`, `created_at`, `updated_at`, `finished_at`

**workflow_steps**
- `id`, `workflow_run_id`, `step_key`, `agent_definition_id` nullable, `status`, `attempt_count`, `input_json`, `result_json`, `error_code`, `started_at`, `finished_at`
- Unique constraint on workflow run and step key.

**approvals**
- `id`, `workflow_run_id` nullable, `generation_job_id` nullable, `requested_by_user_id`, `approver_user_id` nullable, `status`, `reason`, `request_snapshot_json`, `expires_at`, `decided_at`, `created_at`
- Approval must bind to an immutable request snapshot/hash.

### Generation and media

**generation_jobs**
- `id`, `project_id`, `requested_by_user_id`, `workflow_run_id` nullable, `capability`, `operation`, `provider_id` nullable, `model_id` nullable, `provider_job_id` nullable, `status`, `request_hash`, `idempotency_key`, `parameters_json`, `estimated_cost_minor` nullable, `estimated_currency` nullable, `actual_cost_minor` nullable, `actual_currency` nullable, `error_code` nullable, `created_at`, `updated_at`, `finished_at`
- Unique idempotency scope, for example requester + project + idempotency key.

**media_assets**
- `id`, `project_id`, `created_by_user_id`, `generation_job_id` nullable, `asset_type`, `object_key`, `mime_type`, `size_bytes`, `checksum`, `duration_ms` nullable, `width` nullable, `height` nullable, `metadata_json`, `created_at`, `deleted_at` nullable
- Store object keys, not permanent public URLs or raw binary content.

**asset_links**
- `asset_id`, `entity_type`, `entity_id`, `purpose`, `created_at`
- Use only if assets need multiple typed associations; validate entity/project ownership in application logic.

### Providers and usage

**provider_catalog**
- `id`, `display_name`, `status`, `capabilities_json`, `documentation_url`, `created_at`, `updated_at`

**provider_models**
- `id`, `provider_id`, `model_key`, `status`, `capabilities_json`, `pricing_version`, `created_at`, `updated_at`
- Only verified API models should be enabled.

**provider_usage**
- `id`, `generation_job_id`, `provider_id`, `model_id`, `usage_quantity`, `usage_unit`, `cost_minor` nullable, `currency` nullable, `source`, `provider_usage_ref` nullable, `recorded_at`
- Unique provider usage reference where available; ingestion must be idempotent.

Provider secrets are not stored here. Store secret references in trusted server configuration only.

### Credits and audit

**credit_accounts**
- `id`, `owner_user_id`, `currency`, `balance_minor`, `status`, `created_at`, `updated_at`
- If RiRi credits are not monetary, use a separate integer unit and explicit unit label rather than pretending they are currency.

**credit_ledger**
- `id`, `credit_account_id`, `entry_type` (grant, reserve, capture, refund, adjustment), `amount_units`, `reference_type`, `reference_id`, `idempotency_key`, `description`, `created_by_user_id`, `created_at`
- Append-only. Enforce unique idempotency key within the account.
- Define whether amounts are signed or positive with a direction field before coding; do not mix conventions.

**audit_events**
- `id`, `actor_user_id` nullable, `action`, `resource_type`, `resource_id`, `project_id` nullable, `correlation_id`, `metadata_json`, `created_at`
- Never include secrets, session tokens, or full sensitive media contents.

**outbox_events**
- `id`, `event_type`, `aggregate_type`, `aggregate_id`, `payload_json`, `created_at`, `published_at` nullable, `attempt_count`
- Supports reliable queue publication after database commits.

## 5. Index strategy

Initial candidate indexes:
- `projects(owner_user_id, status, updated_at)`
- `project_members(user_id, status, project_id)`
- `stories(project_id, updated_at)`
- `characters(project_id, name)`
- `scenes(project_id, story_id, scene_number)`
- `workflow_runs(project_id, status, created_at)`
- `workflow_steps(workflow_run_id, status)`
- `generation_jobs(project_id, status, created_at)`
- `generation_jobs(requested_by_user_id, idempotency_key)` unique within chosen scope
- `generation_jobs(provider_id, provider_job_id)`
- `media_assets(project_id, created_at)`
- `provider_usage(generation_job_id, recorded_at)`
- `credit_ledger(credit_account_id, created_at)`
- `audit_events(project_id, created_at)`
- `outbox_events(published_at, created_at)`

Index choices must be validated against real query plans and workload. Avoid indexing every JSON field or low-selectivity column without evidence.

## 6. Data integrity and deletion

- Use foreign keys where supported and enable enforcement on every connection.
- Choose cascade/restrict/soft-delete behavior explicitly per relationship.
- Prefer soft deletion for user-visible creative assets where recovery is needed.
- Deleting a user must not silently erase financial/audit records subject to retention requirements.
- Prevent cross-project links and verify ownership in service logic.
- Use schema constraints for enumerations, nonnegative sizes, valid timestamps, and unique identities.
- Keep audit and credit ledger records immutable; corrections use new events.

## 7. Migration layout and conventions

Proposed repository layout:

```text
db/
  migrations/
    0001_identity_projects.sql
    0002_creative_records.sql
    0003_agents_workflows.sql
    0004_generation_media.sql
    0005_providers_usage.sql
    0006_credits_audit_outbox.sql
  seeds/
    development_reference_data.sql
  tests/
    schema_constraints.sql
    migration_smoke_tests.sql
```

Migration rules:
- Number migrations monotonically and never edit an applied migration.
- Include schema version tracking.
- Keep migrations small and deterministic.
- Separate schema migrations from optional development seed data.
- Do not seed real users, secrets, provider keys, or production content.
- Test fresh install and upgrade from the previous schema.
- Back up and verify before any production migration.
- Document recovery/forward-fix if rollback is unsafe.

## 8. Example SQL conventions

Illustrative SQLite-style fragment only; not ready to run until the engine and platform limits are confirmed:

```sql
CREATE TABLE projects (
  id TEXT PRIMARY KEY,
  owner_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 160),
  description TEXT,
  status TEXT NOT NULL CHECK (status IN ('active', 'archived', 'deleted')),
  settings_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX idx_projects_owner_status_updated
  ON projects(owner_user_id, status, updated_at);
```

Do not execute this fragment against an existing database without confirming schema compatibility and migration ordering.

## 9. Credit accounting invariants

- Every credit movement has a unique ledger entry and idempotency key.
- A reservation is linked to one generation/workflow operation.
- Capture cannot exceed the reserved amount unless an explicit authorized adjustment is recorded.
- Refund cannot exceed the remaining refundable reservation.
- Repeated provider callbacks or queue deliveries cannot double-capture or double-refund.
- Balance is derived from ledger or maintained transactionally with reconciliation; choose one authoritative approach.
- Provider monetary costs remain separate from RiRi credit units.

## 10. Backup and restore requirements

- Export schema version and supported record types.
- Include relational records and media manifests; package media bytes separately in encrypted archives or object-storage exports.
- Validate ownership and foreign-key relationships before restore.
- Support dry-run validation and conflict policy.
- Never import provider secrets or live session tokens.
- Record backup/restore audit events.
- Test restores into isolated development resources before relying on backups.

## 11. Test checklist

- [ ] Fresh database migration succeeds.
- [ ] Upgrade from previous schema succeeds.
- [ ] Foreign keys and unique constraints are enforced.
- [ ] Cross-user and cross-project access is denied.
- [ ] Duplicate idempotency keys are handled deterministically.
- [ ] Workflow and generation state transitions reject invalid changes.
- [ ] Credit ledger is append-only and duplicate events do not change balance twice.
- [ ] Provider usage ingestion is idempotent.
- [ ] Soft deletion and restore behavior is tested.
- [ ] Backup export/import preserves supported records and references.
- [ ] Query plans use intended indexes.
- [ ] Development seed data contains no production secrets or private user content.

## 12. Implementation gates and unresolved choices

Before writing executable migrations:
1. Locate and inspect the actual Worker source and current database access code.
2. Verify whether a database binding exists and identify its engine, name, and environment.
3. Confirm runtime SQL dialect, transaction support, limits, and migration tooling.
4. Reconcile current frontend localStorage/IndexedDB records and backup behavior with import requirements.
5. Approve identity model, ownership model, retention policy, and credit unit semantics.
6. Finalize table names, constraints, and migration order.
7. Create an isolated development database and run migrations/tests there only.

## 13. Explicit boundaries

This blueprint is not an executed schema or migration. No database, binding, table, index, seed, or migration was created by this document. Actual Worker source and database configuration remain to be verified. All implementation must remain on `riri-6.0-development`; do not modify `main` or Production Worker `riri-ai-backend`.
