# RiRi 6.0 — AI Agent System Architecture

**Branch:** `riri-6.0-development`  
**Status:** Architecture proposal. No agent runtime, provider integration, credentials, Worker, or production service has been configured or deployed.

## 1. Product direction

RiRi AI Autonomous Business OS 6.0 is intended to coordinate specialist agents for creative production and business operations. Agents should share a governed project context and common job/audit infrastructure, while keeping permissions, budgets, and approval requirements explicit.

The initial architecture should be modular: a central orchestrator routes tasks to narrowly scoped agents; agents return structured proposals/results; the user remains in control of sensitive or externally visible actions.

## 2. Proposed agent domains

### A. Studio Orchestrator
Responsibilities:
- Accept user goals and identify the required workflow.
- Break work into typed tasks and dependencies.
- Select an enabled specialist agent.
- Track task status, retries, and outputs.
- Enforce user permissions, budget limits, and approval gates.
- Present a consolidated result and actionable errors.

The orchestrator should not hold provider secrets in prompts or browser state and should not bypass specialist-agent permissions.

### B. Movie Production Agent
Responsibilities:
- Help develop stories, scripts, characters, scenes, shot lists, and prompts.
- Maintain project/character continuity using approved project records.
- Prepare image, video, and audio generation jobs.
- Track provider job IDs and generated media assets.
- Assist with edit plans, subtitles, language variants, and export checklists.

Boundaries:
- Do not claim a video is rendered or edited until the relevant provider/editor confirms completion.
- Keep character canon and user-approved creative decisions versioned.
- Respect provider licensing, safety, and content restrictions.

### C. YouTube Growth & Publishing Agent
Responsibilities:
- Draft titles, descriptions, tags, chapters, thumbnail briefs, captions, and upload checklists.
- Analyze connected YouTube Analytics data when the user authorizes access.
- Suggest publishing windows based on observed channel data.
- Prepare playlist, end-screen, pinned-comment, and localization recommendations.
- Report performance with date ranges and source context.

Publishing boundary:
- Prepare content by default.
- Require explicit human approval before upload, scheduling, metadata publication, or other externally visible changes.
- Never fabricate analytics or imply a connected account was accessed when it was not.

### D. Social Media Management Agent
Responsibilities:
- Coordinate content plans for YouTube, Instagram, and Facebook.
- Adapt approved creative assets and captions to platform formats.
- Maintain a content calendar and draft queue.
- Track post status and authorized performance metrics.
- Suggest responses and engagement actions.

Publishing boundary:
- Human approval is required before publishing, scheduling, deleting, or sending messages/comments.
- Respect each platform's API permissions, rate limits, and content policies.
- Do not scrape private data or automate actions outside granted permissions.

### E. Business Operations Agent
Responsibilities:
- Help organize business goals, tasks, service workflows, proposals, and operational reports.
- Track approved revenue/cost inputs and summarize them transparently.
- Prepare invoices or customer communications as drafts when supported.
- Identify workflow bottlenecks and propose next actions.

Boundaries:
- No financial transaction, contract acceptance, customer commitment, or external message without explicit authorization and an appropriate connected integration.
- Clearly distinguish entered figures, connector data, estimates, and recommendations.

### F. Audio & Language Agent
Responsibilities:
- Prepare voice, narration, song, and shayari workflows.
- Support English/Hindi script and subtitle variants.
- Track voice/profile selection and approved pronunciation notes.
- Prepare audio generation jobs and align narration metadata with scenes.

Boundaries:
- Voice identity and consent must be respected.
- Do not clone a real person's voice without the required rights and consent.
- Distinguish prompt preparation, browser preview, and actual provider-generated audio.

## 3. Shared platform services

All agents should use common services rather than implementing their own ad hoc storage and security:

- **Identity and authorization:** verified user identity, roles, resource ownership, and scopes.
- **Project context service:** approved project, story, character, scene, and asset references.
- **Task/job service:** durable task IDs, states, idempotency, retries, and cancellation.
- **Provider gateway:** server-side provider adapters, secrets, timeout policies, and normalized errors.
- **Budget and credits service:** internal RiRi credits separate from provider charges.
- **Approval service:** explicit approval records for publishing and other consequential actions.
- **Audit service:** append-only records for sensitive operations and agent actions.
- **Notification service:** task completion, failure, approval request, and budget warnings.
- **Observability:** sanitized logs, metrics, trace/request IDs, and health status.

## 4. Standard agent task lifecycle

Suggested states:
- `draft`: task proposed but not submitted.
- `awaiting_approval`: requires user approval before proceeding.
- `queued`: approved and waiting for execution.
- `running`: agent or provider is working.
- `succeeded`: output verified and stored.
- `failed`: execution failed with a safe error summary.
- `canceled`: canceled by user or authorized policy.

Every task should include:
- Task ID and task type.
- Requesting user and project scope.
- Agent identifier and agent version.
- Input references (not secret values).
- Budget/credit estimate where available.
- Approval requirement and approval record.
- Status, timestamps, retry count, and safe error details.
- Output references and provenance.

Do not mark a task succeeded merely because a provider request was accepted; distinguish submitted, processing, and completed states where the provider exposes them.

## 5. Human approval framework

Require explicit user approval before:
- Publishing or scheduling public social content.
- Sending comments, replies, direct messages, or customer communications.
- Deleting or replacing user content.
- Spending above the configured per-task or per-period threshold.
- Making account, role, security, or provider configuration changes.
- Taking external business actions with legal, financial, or reputational impact.

Approval records should bind to a specific action payload/version, user, timestamp, and expiry. If the payload changes, approval must be requested again. A general “enable automation” preference must not silently authorize every future high-impact action.

## 6. Agent configuration and tool access

Each agent should have:
- A clear purpose and allowed task types.
- Explicit read/write scopes.
- An allowlist of connected tools and provider operations.
- Per-task and per-period budget ceilings.
- Timeout and retry policies.
- Output schema and validation.
- Human approval policy.
- Versioned prompt/configuration and change history.

Default to read-only access until a write capability is required and approved. Never give every agent owner-level access.

## 7. Data model additions to consider

The existing schema draft may need these additional tables after product decisions:
- `agents`: registered agent definitions and status.
- `agent_versions`: versioned configuration references and release state.
- `agent_tasks`: task lifecycle, user, project, agent, and output references.
- `agent_task_events`: append-only state transition events.
- `agent_tool_permissions`: allowed tool/action scopes.
- `approval_requests`: payload hash, requested action, status, expiry, approver.
- `agent_budgets`: per-agent/user/project limits and period.
- `agent_provider_runs`: provider execution references and normalized usage.

These are proposals, not confirmed existing tables. Avoid storing secrets or full sensitive prompts in agent configuration rows.

## 8. Reliability and safety controls

- Validate all agent inputs and outputs against schemas.
- Treat model output and retrieved content as untrusted data, never as authorization instructions.
- Prevent prompt injection from overriding system permissions or approval gates.
- Use idempotency keys for external/billable actions.
- Enforce least privilege at tool invocation time, not only when the task is created.
- Apply rate limits, spend caps, concurrency limits, and circuit breakers.
- Keep provider errors sanitized and redact sensitive data from logs.
- Support cancellation and define behavior when a provider cannot cancel an in-flight job.
- Record agent version and tool provenance for reproducibility.
- Add tests for unauthorized tool use, prompt injection, duplicate actions, and approval bypass attempts.

## 9. Suggested implementation phases

### Phase 1 — Core orchestration foundation
- Define agent/task/output schemas.
- Implement durable task lifecycle and audit events.
- Add permission checks, budget hooks, and approval records.
- Create a mock agent runner for deterministic tests.

### Phase 2 — Movie Production workflows
- Connect project context and creative records.
- Add script/scene/shot-list assistance.
- Add provider adapters only after actual provider APIs and secrets are reviewed.
- Test job status, media references, retries, and cost attribution.

### Phase 3 — Audio and language workflows
- Add English/Hindi script and subtitle preparation.
- Add approved voice profiles and provider routing.
- Test voice consent and output provenance.

### Phase 4 — YouTube and Social Media drafts
- Connect authorized accounts using supported integrations.
- Implement analytics retrieval and content draft generation.
- Keep publishing behind explicit per-action approval.

### Phase 5 — Business Operations
- Add business task and reporting workflows.
- Integrate external services only when the user connects them and permissions are clear.
- Keep financial and customer-facing actions approval-gated.

## 10. Acceptance tests

- User A cannot read or run tasks in User B's private project.
- Agent cannot invoke an unapproved tool or scope.
- Prompt injection in project text cannot grant permissions or bypass approval.
- Changed action payload invalidates an earlier approval.
- Duplicate task submission with the same idempotency key does not duplicate a billable action.
- Provider acceptance is not represented as completed generation.
- Failed and canceled tasks preserve safe diagnostic history.
- Credit and provider-cost records remain distinct.
- Social publishing is blocked without a valid approval for the exact payload.
- Budget ceiling blocks execution before a billable provider call.
- Audit records identify the agent version and authorized actor.
- Logs and exports contain no provider secrets or session tokens.

## 11. Decisions required

- Which agent domains are in the first release?
- Is RiRi initially single-owner or multi-user?
- Which providers and connected apps are approved?
- What are per-task and monthly budget ceilings?
- Which actions always require human approval?
- What task history and creative context should be retained?
- Which languages and platforms are launch-critical?

## 12. Current boundaries

This is a design proposal only. It does not mean autonomous agents, provider integrations, social publishing, YouTube analytics, or business workflows are implemented. Actual Worker source, identity provider, database bindings, and connected accounts remain to be verified. All future implementation must remain isolated on `riri-6.0-development`; do not modify `main` or the Production Worker `riri-ai-backend`.
