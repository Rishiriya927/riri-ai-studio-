# RiRi 6.0 — Core Backend Architecture

**Branch:** `riri-6.0-development`  
**Status:** Architecture proposal only. This document does not confirm that backend services, database bindings, queues, storage, or routes are implemented.

## 1. Objectives

Define a secure, maintainable backend foundation for RiRi AI Autonomous Business OS 6.0. The backend should support:
- Studio projects and creative records.
- Agent and workflow orchestration.
- Provider Gateway and asynchronous generation jobs.
- Media asset ingestion and delivery.
- Identity, roles, owner security, and audit.
- Internal credit accounting and provider cost tracking.
- Backup, restore, and migration.

The architecture must preserve a clear boundary between browser state, trusted backend state, and external providers.

## 2. High-level system

```mermaid
flowchart TD
  UI[Studio Web UI] --> API[Backend API]
  AG[Agent Runtime] --> API
  API --> AUTH[Identity and Policy]
  API --> CORE[Core Domain Services]
  CORE --> DB[(Relational Database)]
  CORE --> Q[Durable Job Queue]
  Q --> WORK[Job Workers]
  WORK --> PG[Provider Gateway]
  PG --> EXT[External AI Providers]
  WORK --> STORE[Object Storage]
  API --> STORE
  CORE --> AUDIT[Audit and Usage Events]
  AUDIT --> DB
```

This is a logical topology, not a statement that these resources currently exist.

## 3. Backend domains

### 3.1 API and request boundary
- Validate content type, payload size, schema, and version.
- Authenticate sessions and authorize every resource access.
- Apply rate limits and request correlation IDs.
- Return stable error codes and normalized response envelopes.
- Keep provider credentials and privileged operations server-side.

### 3.2 Identity and access
- Resolve the authenticated principal from a trusted session.
- Enforce roles such as owner, admin, creator, and viewer only after role assignment is verified.
- Enforce project-level access in addition to global role checks.
- Provide secure owner bootstrap, recovery, session expiry, and revocation.
- Record sensitive access and configuration changes in the audit log.

### 3.3 Core domain services
Separate services/modules should own:
- Projects and project settings.
- Stories, characters, scenes, and production plans.
- Media asset metadata.
- Agent definitions, workflow runs, and approvals.
- Generation jobs and provider usage.
- Credit accounts and append-only ledger.
- Backup/export/import operations.

A domain service owns validation and business rules; route handlers should remain thin.

### 3.4 Agent and workflow runtime
- Agents create typed tasks through approved tools.
- Workflow definitions declare steps, dependencies, permissions, and approval gates.
- Durable workflow state is persisted so execution can resume after restarts.
- Each step has timeout, retry, idempotency, and failure policy.
- Agents cannot call arbitrary provider endpoints or bypass policy services.

### 3.5 Provider Gateway
- Routes capability requests to verified adapters.
- Stores provider credentials only in server-side secrets.
- Normalizes provider submission, status, output, usage, and errors.
- Reconciles unknown outcomes before resubmitting billable work.
- Records provider cost separately from RiRi internal credits.

## 4. Request lifecycle

1. UI or agent submits a versioned request.
2. API authenticates the caller and validates the payload.
3. Authorization service checks user, project, asset, and operation permissions.
4. Policy service checks content rules, budget, rate limits, and approval requirements.
5. Domain service creates a durable record and idempotency identity.
6. Queue schedules the work if execution is permitted.
7. Worker executes the workflow step and invokes the Provider Gateway if needed.
8. Provider result is reconciled and output is validated.
9. Media is stored and asset metadata is persisted.
10. Usage and credit ledger entries are written idempotently.
11. Job/workflow state and sanitized audit events are updated.
12. Authorized clients receive normalized status and scoped asset references.

## 5. Data persistence boundaries

Use a relational database for authoritative structured state:
- Users, roles, sessions or session references.
- Projects and creative records.
- Workflow definitions, runs, and steps.
- Generation jobs and provider job references.
- Asset metadata and ownership.
- Credit accounts, reservations, and ledger entries.
- Provider usage and audit events.

Use object storage for binary media:
- Images, audio, video, and packaged backups.
- Store object keys and metadata in the database, not large binary payloads in ordinary rows.
- Use scoped, expiring access references where appropriate.

Use a durable queue for asynchronous work:
- Queue messages should carry IDs and minimal metadata, not secrets or large media.
- Database state remains the source of truth.
- Consumers must be idempotent and tolerate duplicate delivery.

Browser localStorage and IndexedDB may be used for drafts, cache, and offline staging, but must not be the authority for owner permissions, balances, provider usage, or completed server jobs.

## 6. Transaction and consistency rules

- Create job records and outbox events transactionally where supported.
- Use an outbox/inbox pattern or equivalent to avoid losing events between database writes and queue publication.
- Use unique constraints for idempotency keys and ledger references.
- Use append-only credit ledger entries; corrections are compensating entries, not destructive edits.
- Reconcile provider usage asynchronously when final billing data arrives.
- Do not mark a job succeeded until output ingestion and metadata persistence are confirmed.
- Make backup/restore operations version-aware and auditable.

If the chosen platform cannot provide a multi-record transaction, document and test the compensating/reconciliation strategy.

## 7. Proposed API module boundaries

Proposed versioned route groups:
- `/api/v1/auth/*`
- `/api/v1/projects/*`
- `/api/v1/creative/*`
- `/api/v1/agents/*`
- `/api/v1/workflows/*`
- `/api/v1/generation-jobs/*`
- `/api/v1/providers/*`
- `/api/v1/assets/*`
- `/api/v1/credits/*`
- `/api/v1/owner/*`
- `/api/v1/backups/*`

These are target boundaries, not verified existing endpoints. Before implementation, reconcile them against the actual Worker source and frontend call sites.

## 8. Security model

- Deny by default; authorize each operation and resource.
- Keep secrets in server-side secret bindings only.
- Separate development and production environments, credentials, databases, queues, and buckets.
- Never copy production secrets into development.
- Validate all external input and treat provider output as untrusted.
- Restrict outbound network destinations to approved provider hosts.
- Prevent SSRF, path traversal, insecure direct object references, and cross-project data access.
- Enforce request limits, rate limits, concurrency limits, and abuse controls.
- Redact secrets, tokens, private media URLs, and sensitive prompt content from logs.
- Use signed webhooks and replay protection where applicable.
- Maintain an auditable owner recovery and privileged-action process.

## 9. Reliability and observability

Every request/job/workflow should carry correlation IDs. Track:
- Request counts, latency, and error categories.
- Queue depth, age, retries, and dead-letter count.
- Workflow and generation state transitions.
- Provider availability, rate limits, and unknown outcomes.
- Estimated and actual provider costs.
- Credit reservation, capture, and refund reconciliation.
- Storage ingestion failures and orphaned assets.

Alerts should be based on defined thresholds and observed events. An empty log window must not be treated as proof of health.

## 10. Development and deployment environments

### Development
- Isolated Worker/service deployment.
- Separate database, queue, and object storage.
- Development-only provider credentials.
- Synthetic/test data by default.
- Explicit test spend caps.

### Staging
- Production-like configuration with isolated resources.
- Controlled test accounts and limited provider spend.
- Migration rehearsal and end-to-end smoke tests.

### Production
- Separate resources and secrets.
- Approved release process and rollback plan.
- No direct changes from development.
- No deployment until tests, migration review, and owner approval are complete.

**RiRi 6.0 work remains on `riri-6.0-development`. Do not modify `main` or Production Worker `riri-ai-backend`.**

## 11. Testing strategy

- Unit tests for domain rules, validators, state transitions, and cost calculations.
- Contract tests for API schemas and provider adapters.
- Authorization tests for cross-user and cross-project access.
- Idempotency tests for duplicate requests, queue delivery, and ledger writes.
- Integration tests using isolated development resources.
- Failure tests for timeouts, provider uncertainty, queue redelivery, and storage failure.
- Backup/restore and migration rehearsal.
- End-to-end tests for one complete creative workflow using a mock provider before live provider tests.

## 12. Implementation sequence and gates

1. **Source verification:** inspect the real Worker source, frontend call sites, current bindings, and existing deployment configuration.
2. **Runtime decision:** select the actual backend runtime and platform primitives based on verified source and constraints.
3. **Core contracts:** define shared types, validators, error envelope, auth context, and correlation IDs.
4. **Persistence:** implement schema migrations and repositories in isolated development resources.
5. **Durable execution:** add queue/job lifecycle and idempotent workers.
6. **Security:** implement authz, project scoping, owner controls, and audit.
7. **Provider Gateway:** connect a mock adapter, then one verified provider.
8. **Media pipeline:** validate and store outputs, then expose scoped asset access.
9. **Accounting:** implement internal credit ledger and provider usage reconciliation.
10. **End-to-end validation:** test the complete flow and document operational runbooks.

Do not choose or claim a specific database, queue, or storage binding until the existing source and platform configuration have been inspected.

## 13. Acceptance criteria

- Unauthorized users cannot read or mutate another user's projects, jobs, assets, or credits.
- Agents cannot bypass approval, permissions, or budget rules.
- Duplicate requests and queue redelivery do not create duplicate billable jobs or ledger entries.
- Provider unknown outcomes are reconciled safely.
- Completed media is validated and stored before job success is reported.
- Provider secrets never appear in frontend bundles, Git, logs, or API responses.
- Development tests and resources do not affect production.
- Backup and restore preserve supported creative data and media references.
- Audit records exist for privileged and financial actions.

## 14. Open decisions

The following require source inspection or explicit product decisions:
- Actual Worker source location and current runtime structure.
- Database choice and current schema/bindings.
- Durable queue and object-storage availability.
- Identity/session provider and owner bootstrap model.
- Provider list, verified API entitlements, and spend thresholds.
- Retention, deletion, and backup encryption policy.
- Hosting and deployment topology for the frontend and backend.

## 15. Explicit boundaries

This document is an architecture proposal. It does not claim that a database, queue, storage bucket, authentication system, API route, agent runtime, or provider integration has been created. The current Worker source and live endpoint behavior remain unverified. Implementation must wait for source and environment verification and must remain on `riri-6.0-development`; do not modify `main` or Production Worker `riri-ai-backend`.
