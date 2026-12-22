import { executeClaimedAgentTask } from "./task-execution-service.js";
import { claimNextQueuedTask } from "./task-claim-store.js";

const MAX_BATCH_SIZE = 20;

// A queue adapter must atomically claim a task and return its claim metadata.
// This module deliberately does not query or mutate D1 directly: the existing
// staging schema must be reconciled before a concrete claim SQL adapter ships.
export async function consumeClaimedTaskBatch({
  env,
  actorId,
  claimNextTask,
  executeAgent,
  batchSize = 5,
  now = () => new Date()
}) {
  const claim = typeof claimNextTask === "function"
    ? claimNextTask
    : ({ actorId: claimantId }) => claimNextQueuedTask(env, { actorId: claimantId, nowMs: now().getTime() });
  if (!Number.isInteger(batchSize) || batchSize < 1 || batchSize > MAX_BATCH_SIZE) {
    return { ok: false, status: 400, error: "invalid_batch_size", processed: [] };
  }
  if (typeof actorId !== "string" || !actorId.trim() || actorId.length > 128) {
    return { ok: false, status: 400, error: "invalid_task_actor", processed: [] };
  }

  const processed = [];
  for (let index = 0; index < batchSize; index++) {
    let claim;
    try {
      claim = await claim({ limit: 1, actorId });
    } catch {
      return { ok: false, status: 503, error: "task_claim_failed", processed };
    }
    if (claim == null) break;
    if (!claim || claim.ok !== true || !claim.task) {
      return { ok: false, status: 503, error: "invalid_task_claim", processed };
    }

    const outcome = await executeClaimedAgentTask({
      env,
      task: claim.task,
      actorId,
      executeAgent,
      now
    });
    processed.push({
      taskId: claim.task.taskId,
      ok: outcome.ok === true,
      status: outcome.status,
      state: outcome.state,
      error: outcome.error
    });
    if (!outcome.ok) {
      // Stop the batch on persistence/lease conflicts; do not claim more work
      // after a failed durable state transition.
      return { ok: false, status: outcome.status ?? 503, error: outcome.error ?? "task_execution_failed", processed };
    }
  }

  return { ok: true, status: 200, processed, processedCount: processed.length };
}
