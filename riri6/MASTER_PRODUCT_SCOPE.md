# RiRi AI Autonomous Business OS 6.0 — Master Product Scope

This document is the single implementation checklist for RiRi 6.0. It consolidates the requested product into modules so related work can be delivered in grouped commits. It is a target specification, not a claim that every feature is already built.

## Non-negotiable boundaries

- Keep RiRi 5.0 source, `main`, its Worker, and production data unchanged.
- All 6.0 development stays on `riri-6.0-development`.
- Do not deploy, publish, contact clients, spend money, change permissions/secrets, or run destructive migrations without explicit owner approval.
- Keep provider credentials in server-side secret storage only. Never put keys in Git, browser storage, screenshots, or chat.
- Internal RiRi Credits are an accounting/usage quota only; they are not free provider credits and cannot authorize a purchase.
- Prefer free/open-source providers where quality and licensing permit. Show estimated cost before any paid generation.
- Every external or irreversible action must have a scoped approval record and audit event.

## Product modules and acceptance criteria

### 1. Owner Business HQ
- Owner-only sign-in, secure session lifecycle, MFA-ready architecture, logout and session revocation.
- Overview for projects, channels, clients, tasks, approvals, provider usage, costs, revenue and alerts.
- Project, client, channel and campaign CRUD with validation and audit history.
- Responsive desktop/mobile layout, clear empty/loading/error states, exportable reports.
- Acceptance: unauthenticated requests are rejected; owner can see only authorized workspace data; no token is persisted in browser local storage.

### 2. Master AI Director and agent orchestration
- Agent registry with stable IDs, descriptions, capability tags, input/output schemas and permission scopes.
- Planner decomposes goals into dependency-aware tasks; Director selects eligible agents and assigns work.
- Durable task states: draft, queued, running, waiting_approval, succeeded, failed, cancelled.
- Retry policy with backoff, idempotency keys, timeout, cancellation, checkpoints and dead-letter handling.
- Validate every agent result against a schema; retain provenance and task logs.
- Acceptance: no task can bypass policy gates; retries do not duplicate paid or public side effects.

### 3. Specialist agent suite
- Business strategist and market research agent.
- Project manager and production scheduler.
- Story, screenplay, dialogue, poetry and shayari agents.
- Character/world continuity and scene breakdown agents.
- Image prompt, video prompt, voice/audio and editing-plan agents.
- YouTube growth/SEO, analytics and publishing-preparation agent.
- Social media repurposing agent for YouTube, Instagram and Facebook.
- Lead research, CRM, proposal drafting and service-delivery agents.
- Finance analyst, budget monitor and owner-reporting agent.
- Each agent has explicit capabilities, allowed tools, limits, test cases and human-escalation rules.
- Acceptance: an agent may draft/recommend by default; external actions stay blocked pending approval.

### 4. Provider Gateway and usage ledger
- Provider adapters for LLM, image, video, voice, music/audio and storage.
- Provider catalogue records supported models, regions, resolutions, duration limits, pricing source/date, rate limits and terms/licensing notes.
- Capability-based routing with configurable priority, fallback, timeout and retry.
- Preflight estimate and owner budget ceiling before paid generation.
- Meter request/response usage, provider cost, internal RiRi Credit debit and job ID separately.
- Never promise unlimited/free generation; never silently switch to a paid provider.
- Acceptance: unknown price or unavailable budget means stop and ask owner; every provider call is attributable and auditable.

### 5. Movie and media production studio
- Story Studio: concept, outline, screenplay, dialogue, shayari and song lyrics.
- Characters: character bible, reference images, identity/continuity notes and version history.
- Scene Planner: shot list, camera angle, duration, location, props, lighting and continuity.
- AI Generation: image/video/voice/music jobs through the Provider Gateway.
- Audio Studio: selectable male/female voices, narration, dubbing, sound effects and mixing.
- Movie Editor: timeline/shot assembly, transitions, subtitles, audio tracks and export queue.
- Target export: 1080p baseline, with 720p option and provider/compute capability checks.
- Multi-language: English and Hindi scripts, subtitles, dubbing tracks and language metadata.
- Baxter canon: Baxter is a honey badger; Shayra is a white tiger; Roxy is a female raccoon; Jack is human/stone-human as defined in the character bible. Preserve approved canon and version changes.
- Acceptance: generated assets retain source prompts, provider/model, cost, language, project and character references.

### 6. Media asset management
- Private R2 storage with generated asset metadata, ownership, project linkage and lifecycle state.
- Signed, short-lived download/view URLs; never expose private bucket credentials.
- Upload size/type validation, checksum, duplicate detection and safe deletion/retention policy.
- Asset search by project, character, scene, type, language, status and creation date.
- Acceptance: private media is not publicly accessible by default; every deletion is recoverable or explicitly approved.

### 7. Publishing and audience growth
- Prepare platform-specific title, description, tags, thumbnail brief, chapters, subtitles, playlists and pinned-comment draft.
- YouTube Analytics ingestion and performance summaries when the owner connects an authorized account.
- Recommend upload timing and improvements from actual analytics, clearly label estimates.
- Platform OAuth scopes must be least-privilege and revocable.
- Public publishing, scheduling, metadata changes and paid promotion require exact owner approval.
- Acceptance: preview and checklist are available before any publish action; no automatic public posting without approval.

### 8. CRM and service business
- Lead capture/import, source, qualification, pipeline stages, follow-up dates and activity history.
- Proposal/quotation templates, scope, deliverables, revisions and client approval tracking.
- Project delivery checklist, milestones, feedback and support history.
- Draft outreach only; sending emails/DMs or submitting proposals requires owner approval.
- Acceptance: consent/source and opt-out state are recorded; no unsolicited bulk outreach.

### 9. Finance, budgets and internal credits
- Separate ledgers for provider costs, internal RiRi Credits, expenses, invoices, revenue and refunds.
- Store money as integer minor units with ISO currency; never use floating-point arithmetic for balances.
- Budget per project, provider, month and owner-defined category; alerts before configured limits.
- Revenue dashboard and exportable monthly P&L summary; mark imported/estimated data clearly.
- Payment processing and money movement are out of scope until a separately approved provider and compliance design exist.
- Acceptance: every financial adjustment has actor, reason, source and audit record; no autonomous transfer or payment.

### 10. Security, governance and reliability
- Owner authentication, session revocation, role/permission checks and least-privilege service bindings.
- Rate limits, request size limits, strict content types, origin policy, secure headers and secret rotation runbook.
- Approval requests are action-specific, expire, and cannot be reused for a different action.
- Append-only audit trail for login, configuration, provider use, approvals, data export and protected actions.
- Backups, restore tests, incident response, health checks and dependency/security review.
- Acceptance: protected actions fail closed when identity, scope, budget or policy is uncertain.

### 11. Operations and observability
- Queue depth, task latency, failure rate, provider errors, cost, storage and quota dashboards.
- Structured logs with request/task IDs; redact secrets and sensitive personal data.
- Alerts for repeated failures, budget thresholds, unusual login activity and storage growth.
- Safe retry/replay tooling with idempotency protection.
- Acceptance: operators can trace a task end-to-end without exposing credentials or private user content.

## Delivery order

### Milestone A — Safe foundation
Owner authentication design, strict API boundary, D1 schema, audit/approval enforcement, test harness, isolated staging plan.

### Milestone B — Working control plane
Business HQ connected to authenticated APIs; projects, clients, tasks, agent registry, workflow state and owner approvals.

### Milestone C — Media production vertical
Provider Gateway, cost preflight, asset storage, Story Studio, Characters, Scene Planner, Audio Studio and render/export workflow.

### Milestone D — Growth and service business
YouTube analytics and publishing preparation, social repurposing, CRM, proposals and client delivery.

### Milestone E — Finance and autonomy
Provider/internal credit ledgers, budget controls, reporting, safe autonomous schedules, monitoring, backup/restore and incident workflows.

## Definition of done for every module

1. Source code and schema are committed only to the 6.0 development branch.
2. Typecheck, static validation, unit tests and relevant integration tests pass.
3. Negative tests cover unauthorized access, malformed input, size limits, retries and approval bypass.
4. Documentation describes actual behavior and known limitations.
5. Staging integration is verified before production is considered.
6. Production remains untouched until the owner explicitly approves a specific deployment.

## Current execution note

The current repository contains an early API Worker, a static Business HQ preview, D1/R2 development bindings, basic project/task/approval/media routes and mocked integration tests. It is not yet a complete autonomous business OS or movie studio. The milestones above are the implementation backlog; do not mark a module complete merely because its specification exists.
