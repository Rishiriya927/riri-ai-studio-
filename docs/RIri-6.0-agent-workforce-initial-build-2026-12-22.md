# RiRi 6.0 Agent Workforce — initial build

## What was created

A first-party, versioned agent catalog has been added at `workers/preview/src/agents/registry.js` and a read-only catalog route has been added to the isolated preview Worker source:

- `GET /api/agents/catalog`

The catalog currently defines seven specialist roles:

1. Central Orchestrator — task decomposition, routing, dependencies, result synthesis.
2. Developer Agent — repository inspection, code generation, refactoring and static review.
3. Backend & API Agent — Worker routes, validation, provider adapters and API contracts.
4. Database Agent — schema inspection, data mapping, migration drafting and query review.
5. QA & Testing Agent — test planning, unit/integration testing and regression checks.
6. Security Agent — threat modelling, authentication/permission review and secret hygiene.
7. Research & Integration Agent — documentation research, provider comparisons, integration planning and cost estimation.

Each definition includes a stable ID, version, capabilities, permission scope, and actions requiring human approval.

## Important status distinction

These seven entries are **agent specifications registered in code**, not seven fully autonomous AI runtimes. The catalog route deliberately returns `execution: "not_enabled"`. No model/provider calls, task dispatch, background execution, or agent-to-agent handoff have been enabled yet.

This is intentional: model credentials and budget limits have not been configured for the 6.0 preview environment, and owner authentication is not yet implemented. The agents must not be allowed to execute arbitrary repository, database, deployment, or external publishing actions before those controls exist.

## Existing database alignment

The existing D1 schema already contains `agent_registry`, `agent_tasks`, `workflow_runs`, `approvals`, and `approval_events`. Their actual columns were inspected read-only. No records were inserted and no migration was applied. A later bootstrap step should register these seven definitions into `agent_registry` using parameterized, idempotent upserts after the authenticated owner/task system is ready.

## Next implementation stages

1. Add an authenticated task intake endpoint that validates agent ID, objective, input size, idempotency key and permission scope.
2. Add a durable queue/dispatcher using the existing task and workflow tables, with leases/retry limits and explicit task states.
3. Add provider adapters behind server-side secrets and per-task spending limits.
4. Implement specialist execution contracts and evidence-bearing outputs.
5. Add approval gates for migrations, deployments, credential changes, spending, and external publishing.
6. Add integration tests, failure/retry tests, audit events, and owner-facing task review UI.

## Safety

All changes are confined to `riri-6.0-development` and the separate `riri6-api-preview` Worker source. RiRi 5.0 production Worker and production data are not changed.
