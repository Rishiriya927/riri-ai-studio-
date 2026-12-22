# RiRi 6.0 Agent Task Contracts — 2026-12-22

## Implemented in source

- `workers/preview/src/agents/task-contract.js` provides side-effect-free request validation, task lifecycle transition checks, and a centralized high-impact action approval gate.
- `workers/preview/test/agent-task-contract.test.js` adds Node.js test cases for accepted/rejected task payloads, lifecycle transitions, and approval-required action types.

## Contract rules

- Only IDs present in the first-party agent registry are accepted.
- Objective is required and capped at 4,000 characters.
- Input must be a JSON object capped at 32 KiB.
- An idempotency key is mandatory and capped at 128 characters.
- Project ID is optional and bounded.
- Task state transitions are explicit; terminal success/cancelled states cannot be restarted.
- Failed tasks may be re-queued; running tasks may be retried to queued.
- Deployments, merges, migrations, data writes/deletes, secret changes, credential rotation, provider spending, external publishing and production changes are approval-gated.

## Not yet enabled

These helpers do not dispatch tasks, call an AI model, write to D1, or run agents. The preview Worker remains catalog + health only. No unauthenticated task endpoint has been exposed.

## Next safe integration

After owner authentication is implemented, add a protected task-intake route that:
1. derives owner identity from the verified session (never from request JSON);
2. validates with `validateTaskRequest`;
3. verifies the project belongs to that owner;
4. inserts `agent_tasks` and `workflow_runs` with parameterized SQL and idempotency handling;
5. emits an audit event;
6. hands queued tasks to a bounded dispatcher with retry/lease rules;
7. requires approval before any high-impact side effect.

The new test file is committed but has not yet been run in a configured Node test environment. Do not call these tests passing until executed and recorded.
