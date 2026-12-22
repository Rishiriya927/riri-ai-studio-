# RiRi 6.0 Target Architecture

## Proposed layers

- **Dashboard:** React + TypeScript Business HQ.
- **API:** Cloudflare Workers for authenticated application APIs.
- **Data:** Cloudflare D1 for structured records and transactional workflows.
- **Media storage:** Cloudflare R2 for generated assets and exports.
- **Background work:** Cloudflare Queues and Workflows for durable asynchronous jobs.
- **Compute:** Separate local or cloud GPU/FFmpeg workers for heavy video rendering; do not run long video renders inside request handlers.
- **Provider gateway:** One adapter per AI provider, with usage metering, limits, retries, timeouts, idempotency, and fallback.
- **Security:** Role-based access, encrypted secrets, owner approvals, audit history, rate limits, and least-privilege OAuth scopes.

## Core modules

- `business-hq`: projects, channels, clients, tasks, dashboard metrics.
- `master-director`: task planning, agent routing, result validation.
- `agent-core`: agent contracts, execution context, tool permissions.
- `workflow-engine`: durable jobs, retries, checkpoints, cancellation.
- `provider-gateway`: model and media provider adapters.
- `media-engine`: scripts, scenes, assets, audio, editing and exports.
- `social-connectors`: YouTube and eligible Meta publishing integrations.
- `crm`: leads, qualification, proposals and follow-ups.
- `billing-engine`: invoices, payments, expenses and budget ledger.
- `security`: authentication, approvals, audit logs and policy checks.
- `autonomous-maintenance`: health checks, dependency review, staging tests and rollback.

## Data rules

- Store money as integer minor units plus ISO currency code.
- Keep provider usage separate from internal RiRi credits.
- Never label internal credits as free or unlimited provider credits.
- Keep OAuth tokens and API secrets out of source control.
- Use idempotency keys for paid generation and financial operations.
- Record approvals and security-sensitive actions in an append-only audit trail.

## Autonomous operation policy

Routine diagnostics, reports and safe retries may run automatically within configured limits. Paid subscriptions, budget increases, client outreach, public publishing, payment/refund actions, credential or permission changes, and production deployments require owner approval.

## Deployment policy

Develop and test in isolation. Run automated checks, deploy to staging, verify provider integrations, then request owner approval before production deployment. Keep a known-good release and rollback path.
