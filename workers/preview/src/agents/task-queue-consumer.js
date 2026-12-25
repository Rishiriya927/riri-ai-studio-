import { executeClaimedAgentTask } from "./task-execution-service.js";
import { claimNextQueuedTask } from "./task-claim-store.js";

const MAX_BATCH_SIZE = 20;

export async function consumeClaimedTaskBatch({ env, actorId, projectId, claimNextTask, executeAgent, batchSize = 5, now = () => new Date() }) {
  if (!Number.isInteger(batchSize) || batchSize < 1 || batchSize > MAX_BATCH_SIZE) return { ok: false, status: 400, error: "invalid_batch_size", processed: [] };
  if (typeof actorId !== "string" || !actorId.trim() || actorId.length > 128) return { ok: false, status: 400, error: "invalid_task_actor", processed: [] };
  if (typeof projectId !== "string" || !projectId.trim() || projectId.length > 128) return { ok: false, status: 400, error: "invalid_task_project", processed: [] };

  const claimTask = typeof claimNextTask === "function" ? claimNextTask :
    ({ actorId: claimantId, projectId: scopedProjectId }) => claimNextQueuedTask(env, { actorId: claimantId, projectId: scopedProjectId, nowMs: now().getTime() });
  const processed = [];
  for (let index = 0; index < batchSize; index++) {
    let claim;
    try { claim = await claimTask({ limit: 1, actorId, projectId }); }
    catch { return { ok: false, status: 503, error: "task_claim_failed", processed }; }
    if (claim == null || (claim.ok === true && claim.task == null)) break;
    if (!claim || claim.ok !== true || !claim.task || claim.task.projectId !== projectId) return { ok: false, status: 503, error: "invalid_task_claim", processed };

    const outcome = await executeClaimedAgentTask({ env, task: claim.task, actorId, executeAgent, now });
    processed.push({ taskId: claim.task.taskId, ok: outcome.ok === true, status: outcome.status, state: outcome.state, error: outcome.error });
    if (!outcome.ok) return { ok: false, status: outcome.status ?? 503, error: outcome.error ?? "task_execution_failed", processed };
  }
  return { ok: true, status: 200, processed, processedCount: processed.length };
}
