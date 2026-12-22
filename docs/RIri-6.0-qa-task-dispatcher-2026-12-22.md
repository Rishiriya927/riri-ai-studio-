# RiRi 6.0 QA Task Dispatcher — 2026-12-22

## Implemented

- Added an internal-only `executeQueuedQaTask` primitive.
- Claims only tasks with `agent_id = 'qa'` and `status = 'queued'`.
- Uses a D1 batch for the conditional queued-to-running claim and workflow transition.
- Loads the task objective and workflow input from D1 after claiming.
- Invokes the bounded QA model adapter.
- Persists success or failure to both `agent_tasks` and `workflow_runs`.
- Writes an audit event for completed and failed model execution.
- Rejects malformed task IDs and missing actor identity.
- Sanitizes arbitrary provider error strings before persistence.
- No HTTP route or public trigger is connected.

## What this does not yet provide

- It is not an end-to-end authenticated task API.
- It does not create owner sessions or authorize projects itself; caller must supply a verified actor after authorization.
- It has no lease/recovery mechanism for a Worker crash after the task is marked running. A later additive schema change should add claim token/lease expiry/attempt counters and recovery before unattended production operation.
- It does not run repository tests or inspect GitHub. The current QA agent is an analysis-only model review; its result explicitly says `testsExecuted: false`.
- No real model inference was run and no deployment was performed.

## Next

1. Add a lease/recovery model to the task schema with an approved additive migration.
2. Finish owner authentication and project authorization.
3. Expose a protected owner task submission/status API.
4. Invoke this dispatcher only from a trusted internal trigger.
5. Deploy only to the isolated `riri6-api-preview` Worker after explicit approval, then verify a real QA inference and persisted result.
6. Preserve RiRi 5.0 production resources unchanged.
