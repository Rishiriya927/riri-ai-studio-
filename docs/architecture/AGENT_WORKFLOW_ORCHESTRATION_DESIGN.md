# RiRi 6.0 — Agent Workflow and Orchestration Technical Design

**Branch:** `riri-6.0-development`  
**Status:** Technical design proposal. No orchestration runtime or executable agent workflow has been deployed.

## 1. Architecture overview

The orchestration layer coordinates work but does not replace authentication, authorization, provider adapters, or human approval.

Logical request path:

1. Frontend submits a typed task request to the 6.0 API.
2. API authenticates the user and resolves project permissions.
3. Task validator checks the request schema, supported task type, and limits.
4. Orchestrator builds a dependency plan from approved workflow templates.
5. Policy service evaluates permissions, budgets, and approval requirements.
6. Approved tasks are persisted and queued.
7. Worker executes one eligible step using an allowlisted agent/tool adapter.
8. Output is validated, stored as a reference, and the task event is recorded.
9. Orchestrator schedules dependent steps or marks the workflow complete.
10. Frontend receives status and asks the user to approve any gated action.

The orchestrator must not execute arbitrary model-generated code or accept model output as a policy decision.

## 2. Core concepts

### Workflow definition

A versioned, reviewed template describing:
- Workflow type and version.
- Allowed input schema.
- Ordered or dependency-linked steps.
- Agent assigned to each step.
- Allowed tools and permission scopes.
- Budget/credit policy.
- Approval gates.
- Retry and timeout policy.
- Output schema and completion criteria.

Workflow definitions should be stored as reviewed application configuration, not arbitrary user-supplied executable scripts.

### Workflow run

One execution instance:
- `workflow_run_id`
- `workflow_type` and `workflow_version`
- `requested_by_user_id`
- `project_id` (optional)
- `status`
- `input_reference`
- `created_at`, `started_at`, `completed_at`
- `budget_limit` and reserved amount
- `approval_state`

### Workflow step

One independently tracked operation:
- `step_id`, `workflow_run_id`, `step_key`
- `agent_id` and `agent_version`
- `status`
- `input_reference`, `output_reference`
- `attempt_count`, `max_attempts`
- `next_attempt_at`
- `started_at`, `completed_at`
- `safe_error_code`, `safe_error_message`

## 3. State machines

### Workflow run states

- `draft`: plan created but not submitted.
- `awaiting_approval`: a required approval is pending.
- `queued`: accepted and ready to execute.
- `running`: one or more steps are executing.
- `succeeded`: all required steps completed and outputs validated.
- `failed`: a non-recoverable failure prevents completion.
- `canceled`: canceled by an authorized user or policy.

### Step states

- `blocked`: dependency or approval not satisfied.
- `queued`: eligible for execution.
- `running`: currently executing.
- `awaiting_approval`: step requires a user decision.
- `retry_wait`: retry scheduled after a transient failure.
- `succeeded`: output validated and persisted.
- `failed`: terminal step failure.
- `canceled`: step canceled.

Only explicit, valid transitions are permitted. Terminal states cannot be silently reopened; a retry should be represented as a new attempt or an explicit controlled transition with an audit event.

## 4. Dependency scheduling

- A step may start only when all declared dependencies have succeeded.
- Failed dependencies block downstream steps unless the workflow definition explicitly declares a safe fallback.
- Independent steps may run in parallel within configured concurrency limits.
- The scheduler must enforce per-user, per-project, per-provider, and global concurrency caps.
- A workflow should be resumable after process restart by reading persisted state.
- Do not rely on in-memory promises or browser tabs as the durable task queue.

## 5. API contract proposal

All routes below are proposals and must be checked against the actual 6.0 Worker design before implementation.

### Create a workflow run

`POST /api/v1/workflows`

Request fields:
- `workflowType`
- `projectId` (optional)
- `input`
- `idempotencyKey`

Response:
- `workflowRunId`
- `status`
- `requiresApproval`
- `createdAt`

### Get workflow status

`GET /api/v1/workflows/{workflowRunId}`

Response:
- `workflowRunId`
- `status`
- `steps[]` with step key, agent label, status, attempt count, and safe error summary
- `approvalState`
- `createdAt`, `updatedAt`

### Cancel workflow

`POST /api/v1/workflows/{workflowRunId}/cancel`

Must verify owner/project permission and cancel only steps that can safely be canceled. Provider cancellation may be best-effort; report when an upstream operation cannot be stopped.

### Approve a gated step

`POST /api/v1/approvals/{approvalId}/decision`

Request:
- `decision`: approve or reject
- `payloadHash`: exact approved action version

Approval must be bound to the exact action payload, user, expiry, and workflow step. A changed payload requires a new approval.

## 6. Policy evaluation order

Before enqueueing or executing a step:

1. Authenticate the requesting user.
2. Confirm account is active.
3. Verify project/resource ownership and role.
4. Verify workflow and agent are enabled.
5. Check tool allowlist and requested scope.
6. Validate input/output schema and size limits.
7. Check approval requirement and exact payload hash.
8. Estimate/reserve budget according to configured policy.
9. Enforce rate and concurrency limits.
10. Persist the decision and enqueue the step.

Repeat critical authorization and budget checks at execution time; do not rely only on checks made when the workflow was created.

## 7. Retries, idempotency, and failure handling

- Use an idempotency key for workflow creation and every external billable action.
- Retry only classified transient failures such as eligible timeouts or rate limits.
- Use bounded exponential backoff with jitter and provider-specific retry guidance.
- Do not retry invalid input, authorization denial, policy denial, or user rejection.
- Avoid retrying an external action when its outcome is unknown unless the provider supports idempotency or reconciliation.
- Store sanitized error codes and a correlation/request ID.
- Provide manual retry as a new controlled attempt after showing the previous outcome.
- Enforce maximum attempts and total workflow duration.

## 8. Budget and credit handling

- Estimate cost before submission where provider pricing is known.
- Show estimates and uncertainty to the user.
- Reserve internal RiRi credits atomically before billable execution when the credit feature is enabled.
- Record actual provider usage separately from internal credit movements.
- Capture or refund reservations idempotently after verified outcomes.
- If provider cost is unknown, mark it unknown rather than inventing a value.
- Block execution when configured budget ceilings would be exceeded.
- Require explicit approval for spend above the user's configured threshold.

## 9. Human approval gates

Default approval-required actions:
- Public publishing or scheduling.
- Sending comments, replies, messages, or customer communications.
- Deleting/replacing user content.
- Credit adjustments or high-cost generation above threshold.
- Account, role, security, or provider configuration changes.

Approval record must include:
- Approver user ID.
- Workflow and step IDs.
- Action type and payload hash.
- Decision and timestamp.
- Expiry and policy version.

Approval is not transferable to a changed payload or a different target account.

## 10. Persistence additions

Proposed tables to add after the core schema is approved:
- `workflow_definitions`
- `workflow_runs`
- `workflow_steps`
- `workflow_step_attempts`
- `workflow_events`
- `approval_requests`
- `workflow_idempotency_keys`

Keep state transitions and audit events append-only where practical. Store large inputs/outputs in object storage and keep scoped references in relational rows. Add indexes for status/next-attempt scheduling, workflow owner/date, and step dependency lookup.

## 11. Security and prompt-injection controls

- Treat user text, imported documents, generated output, and provider responses as untrusted input.
- Agent instructions cannot grant tools or permissions.
- Tool permissions are checked by backend policy at call time.
- Do not pass secrets into model context.
- Restrict tools to typed operations with validated arguments.
- Require confirmation for actions with external side effects.
- Do not allow agents to alter workflow definitions, role assignments, approval policy, or budget ceilings.
- Redact secrets and personal data from logs and error messages.

## 12. Observability

Track:
- Workflow/step counts by status.
- Queue wait and execution duration.
- Retry counts and terminal failure categories.
- Provider latency and error rates.
- Credit reservations, captures, and refunds.
- Approval wait time and rejection rate.
- Agent/tool usage by version.

Use correlation IDs across API, workflow, provider, and audit records. Do not expose internal stack traces or secrets to users.

## 13. Testing requirements

- Dependency steps do not run before prerequisites succeed.
- Independent steps run within concurrency limits.
- Process restart resumes queued/retryable work from persisted state.
- Invalid state transitions are rejected.
- Duplicate create requests with the same idempotency key do not create duplicate runs.
- Unknown provider outcome does not trigger unsafe duplicate billing.
- Approval for an old payload cannot authorize a changed payload.
- Authorization is rechecked at step execution.
- Budget ceiling blocks provider invocation before cost is incurred.
- Cancellation reports provider operations that could not be stopped.
- Prompt injection cannot expand tool permissions.
- Workflow output is marked succeeded only after schema validation and persistence.

## 14. Implementation sequence

1. Review and approve workflow/task schema and state machines.
2. Implement a deterministic mock orchestrator with no external provider calls.
3. Add persistence and restart/resume tests on isolated development resources.
4. Add authentication, authorization, budget, and approval policy checks.
5. Add one low-risk read-only specialist workflow.
6. Add Movie Production job orchestration after provider contracts are verified.
7. Add social/YouTube draft workflows; keep publishing approval-gated.
8. Add external publishing only after connected-account permissions and explicit approval are tested.

## 15. Blockers and boundaries

- Actual Worker source and deployment configuration remain unverified.
- Database and queue products/bindings are not confirmed.
- Identity provider and session model are not selected.
- Provider contracts, costs, and cancellation semantics need verification.
- No executable agent runtime or workflow has been built by this document.

All implementation must remain on `riri-6.0-development`. Do not modify `main`, production bindings, or the Production Worker `riri-ai-backend`.
