import { executeClaimedAgentTask } from "./task-execution-service.js";
import { claimNextQueuedTask } from "./task-claim-store.js";

const MAX_BATCH_SIZE = 20;

export async function consumeClaimedTaskBatch({ env, actorId, projectId, claimNextTask, executeAgent, batchSize = 5, now = () => new Date(), allowedAgentIds }) {
  if (!Number.isInteger(batchSize) || batchSize < 1 || batchSize > MAX_BATCH_SIZE) return { ok: false, status: 400, error: "invalid_batch_size", processed: [] };
  if (typeof actorId !== "string" || !actorId.trim() || actorId.length > 128) return { ok: false, status: 400, error: "invalid_task_actor", processed: [] };
  if (typeof projectId !== "string" || !projectId.trim() || projectId.length > 128) return { ok: false, status: 400, error: "invalid_task_project", processed: [] };

  const claimTask = typeof claimNextTask === "function" ? claimNextTask :
    ({ actorId: claimantId, projectId: scopedProjectId }) => claimNextQueuedTask(env, { actorId: claimantId, projectId: scopedProjectId, nowMs: now().getTime(), allowedAgentIds });
  const claims = [];
  for (let index = 0; index < batchSize; index++) {
    let claim;
    try { claim = await claimTask({ limit: 1, actorId, projectId }); }
    catch { return { ok: false, status: 503, error: "task_claim_failed", processed: [] }; }
    if (claim == null || (claim.ok === true && claim.task == null)) break;
    if (!claim || claim.ok !== true || !claim.task || claim.task.projectId !== projectId || (allowedAgentIds && !allowedAgentIds.includes(claim.task.agentId))) {
      return { ok: false, status: 503, error: "invalid_task_claim", processed: [] };
    }
    claims.push(claim.task);
  }

  // Claims are acquired sequentially (each claim is atomic and project-scoped);
  // execution then runs concurrently within the validated bounded batch.
  const processed = await Promise.all(claims.map(async task => {
    const outcome = await executeClaimedAgentTask({ env, task, actorId, executeAgent, now });
    return { taskId: task.taskId, ok: outcome.ok === true, status: outcome.status, state: outcome.state, error: outcome.error };
  }));
  const failed = processed.find(item => !item.ok);
  if (failed) return {
    ok: false,
    status: failed.status ?? 503,
    error: failed.error ?? "task_execution_failed",
    processed,
    processedCount: processed.length
  };
  return { ok: true, status: 200, processed, processedCount: processed.length };
}
