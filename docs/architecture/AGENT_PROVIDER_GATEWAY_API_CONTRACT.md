# RiRi 6.0 — Agent to Provider Gateway API Integration Contract

**Branch:** `riri-6.0-development`  
**Status:** Contract proposal only. It is not a deployed API and does not confirm that a Worker route, provider, queue, or database is implemented.

## 1. Scope

Define the internal contract used by RiRi agents and workflow steps to request AI capabilities through the Provider Gateway. Agents must not call provider APIs directly and must not receive provider credentials.

The contract separates:
- Agent intent and user-approved parameters.
- Authorization, budget, and approval decisions.
- Provider selection and provider-specific API mapping.
- Durable job tracking and media delivery.
- Usage, cost, and internal-credit accounting.

## 2. Trust boundaries

**Browser / Studio UI**
- May submit user intent and display job status.
- Must not select privileged provider credentials or set authoritative spend limits.
- Must not be trusted to assert owner permissions, approval, provider cost, or job completion.

**Agent runtime**
- May propose a capability request within its assigned permissions.
- Cannot bypass user approval, project access, policy, or budget checks.
- Receives normalized responses only.

**RiRi backend / Gateway**
- Authenticates the caller and authorizes the project and action.
- Resolves approval and budget policy from trusted server-side state.
- Selects an enabled adapter and stores job state.
- Owns provider credentials, idempotency, reconciliation, and audit events.

**Provider adapter**
- Calls only its configured provider endpoints.
- Validates provider-specific constraints.
- Normalizes provider status, usage, output references, and errors.

## 3. Proposed internal endpoints

These are logical route proposals; actual route names must be aligned with the verified Worker source before implementation.

| Method | Proposed route | Purpose |
|---|---|---|
| POST | `/api/v1/generation-jobs` | Validate and submit a capability request |
| GET | `/api/v1/generation-jobs/:jobId` | Read authorized normalized job status |
| POST | `/api/v1/generation-jobs/:jobId/cancel` | Request cancellation where supported |
| GET | `/api/v1/providers/capabilities` | List enabled, verified capabilities safe for the caller |
| POST | `/api/v1/approvals/:approvalId/decision` | Record an authorized human approval or rejection |
| GET | `/api/v1/projects/:projectId/assets/:assetId` | Retrieve authorized asset metadata or a scoped access reference |

No endpoint should expose secret values, raw provider headers, or unrestricted provider URLs.

## 4. Job submission request

Proposed request body:

```json
{
  "capability": "video",
  "operation": "image_to_video",
  "projectId": "project_123",
  "modelPreference": {
    "providerId": "provider_alias",
    "modelId": "model_alias"
  },
  "prompt": "User-approved scene prompt",
  "inputAssetIds": ["asset_456"],
  "parameters": {
    "durationSeconds": 5,
    "aspectRatio": "16:9",
    "resolution": "1080p"
  },
  "approvalId": null,
  "clientRequestId": "client-generated-unique-id"
}
```

Rules:
- The example identifiers are illustrative, not real records.
- Provider/model preference is a preference, not permission to use a disabled provider.
- Validate every parameter against the selected model's verified capability definition.
- Resolve asset IDs server-side and verify project ownership/access.
- The server creates the idempotency key or validates a caller-scoped key under a documented policy.
- Never accept client-supplied cost, credit balance, owner role, approval status, or secret reference as authoritative.

## 5. Submission response

Return a normalized result:

```json
{
  "jobId": "job_789",
  "status": "approval_required",
  "capability": "video",
  "selectedProvider": null,
  "costEstimate": {
    "amountMinor": 0,
    "currency": "USD",
    "status": "not_available"
  },
  "approval": {
    "approvalId": "approval_001",
    "reason": "Estimated spend exceeds the configured approval threshold"
  }
}
```

The example is illustrative. A zero amount with `not_available` means no estimate is available; it must never be interpreted as free.

For an accepted provider submission, return `queued` or `submitted`, never `succeeded` until output completion and ingestion are verified.

## 6. Normalized job states

Proposed state machine:

- `created`: request persisted but not yet evaluated.
- `rejected`: validation, authorization, or policy check failed.
- `approval_required`: waiting for human decision.
- `queued`: approved and waiting for execution capacity.
- `submitted`: provider accepted the request.
- `processing`: provider reports active processing.
- `succeeded`: output verified and stored.
- `failed`: definitive failure.
- `cancel_requested`: cancellation requested but not confirmed.
- `canceled`: cancellation confirmed.
- `unknown`: provider outcome cannot yet be determined.

Allowed transitions must be enforced server-side. Terminal states must not silently revert. An unknown outcome must trigger reconciliation, not an automatic duplicate billable submission.

## 7. Job status response

```json
{
  "jobId": "job_789",
  "status": "processing",
  "capability": "video",
  "createdAt": "2026-12-21T10:00:00Z",
  "updatedAt": "2026-12-21T10:01:00Z",
  "progress": {
    "percent": null,
    "message": "Provider processing"
  },
  "outputs": [],
  "cost": {
    "estimatedAmountMinor": null,
    "actualAmountMinor": null,
    "currency": "USD",
    "status": "pending"
  },
  "error": null
}
```

Progress is optional and must not be fabricated if the provider does not report it. All timestamps should be UTC ISO 8601.

## 8. Approval contract

Human approval is required when policy says the request exceeds a spend threshold, changes provider/data handling materially, or needs an explicitly authorized action.

Approval record should include:
- Approval ID and requesting user/agent.
- Project and job/request reference.
- Exact provider/model choice when known.
- Estimated cost, currency, estimate timestamp, and uncertainty.
- Data categories to be sent.
- Expiry time and decision.
- Approver identity and audit timestamp.

Approval must be bound to the exact request parameters and expire when material parameters change. Agents cannot approve their own requests unless a separately authorized policy explicitly permits it.

## 9. Error contract

Use stable, safe error categories:

| Code | Meaning | Retry guidance |
|---|---|---|
| `INVALID_REQUEST` | Invalid or unsupported parameters | Do not retry unchanged |
| `UNAUTHENTICATED` | Missing or invalid session | Re-authenticate |
| `FORBIDDEN` | Caller lacks permission | Do not retry without permission change |
| `APPROVAL_REQUIRED` | Human approval pending | Wait for decision |
| `BUDGET_EXCEEDED` | Policy budget limit reached | Requires policy/user action |
| `RATE_LIMITED` | Gateway or provider rate limit | Retry only after bounded delay |
| `PROVIDER_UNAVAILABLE` | Provider unavailable | Retry under policy; fallback may need approval |
| `PROVIDER_REJECTED` | Provider definitively rejected request | Correct request or credentials |
| `PROVIDER_TIMEOUT_UNKNOWN` | Submission outcome uncertain | Reconcile before resubmitting |
| `OUTPUT_INVALID` | Output failed validation | Mark failed and audit |
| `INTERNAL_ERROR` | Unexpected backend error | Use correlation ID; bounded retry only if safe |

Responses should include a correlation ID and safe user-facing message. Never expose stack traces, API keys, authorization headers, or raw provider responses.

## 10. Idempotency and duplicate protection

- A logical user action must map to one stable request identity.
- Persist idempotency key, request hash, and submission outcome.
- Repeated identical submissions return the existing job when safe.
- Reuse of a key with different material parameters returns a conflict.
- After timeout, reconcile by provider request ID or provider-supported idempotency key before any new submission.
- Credit reservation, capture, refund, and usage ingestion must each be idempotent.

## 11. Agent tool contract

Expose a narrow agent tool such as `request_generation` with:
- Capability and operation.
- Prompt or approved prompt reference.
- Project ID.
- Authorized input asset IDs.
- Validated generation parameters.
- Optional user-selected model preference.

Do not expose:
- Provider API keys or arbitrary headers.
- Arbitrary fetch URLs or raw provider endpoints.
- Direct spend-limit overrides.
- Owner/admin role claims.
- Approval bypass flags.
- Unrestricted database or object-storage access.

The tool returns a job ID and normalized state. The agent can poll the authorized status endpoint or wait for a workflow event; it must not invent completion.

## 12. Event contract

Internal events may include:
- `generation.requested`
- `generation.approval_required`
- `generation.approved`
- `generation.rejected`
- `generation.submitted`
- `generation.progressed`
- `generation.succeeded`
- `generation.failed`
- `generation.canceled`
- `generation.reconciled`
- `provider.usage_recorded`

Each event should carry event ID, job ID, project ID, timestamp, schema version, and minimal required metadata. Events must not contain secrets or unnecessary prompt/media contents. Consumers must tolerate duplicate and out-of-order delivery.

## 13. Security and privacy requirements

- Authenticate every route and authorize every project/job/asset lookup.
- Apply CSRF protections where cookie-based sessions are used.
- Validate request size, content type, enum values, numeric ranges, and asset ownership.
- Restrict outbound provider hosts; block arbitrary user-supplied URLs to prevent SSRF.
- Verify webhook signatures and replay protection when webhooks are supported.
- Rate-limit by user, project, agent, and provider.
- Log sanitized security events and redact sensitive content.
- Apply retention/deletion policies to prompts, media, and provider job metadata.

## 14. Contract test matrix

- Valid request for each capability family.
- Unsupported model, resolution, duration, aspect ratio, or voice rejected.
- Unauthorized project and asset references rejected.
- Approval required, approved, rejected, expired, and changed-request cases.
- Duplicate request with same idempotency key returns one job.
- Same key with changed request body returns conflict.
- Provider timeout with unknown outcome is reconciled without duplicate charge.
- Provider rate limit respects bounded retry.
- Provider output with invalid MIME type, dimensions, duration, or URL is rejected.
- Status endpoint hides jobs from unauthorized callers.
- Agent cannot override spend, permissions, or approval.
- Usage and credit ledger events remain consistent under duplicate delivery.

## 15. Implementation gate

Before coding against this contract:
1. Inspect the actual Worker source and existing routes.
2. Reconcile route names and authentication headers with the current frontend.
3. Confirm isolated development database, queue, and storage resources.
4. Confirm the selected provider's official API contract and account access.
5. Implement schemas and mock-adapter tests first.
6. Add one provider in development and verify end-to-end job lifecycle.
7. Keep production resources and credentials untouched.

## 16. Explicit boundaries

This document is a proposed internal contract, not a claim of a live API. It does not verify any provider integration, route, secret, queue, database, or storage binding. Do not deploy this contract as-is. All implementation must remain on `riri-6.0-development`; do not modify `main` or Production Worker `riri-ai-backend`.
