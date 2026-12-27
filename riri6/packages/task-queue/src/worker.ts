import { D1TaskQueue, type D1QueueDatabase } from "./d1-task-queue";

export interface QueueWorkerTask {
  id: string; project_id: string; agent_id: string; objective: string;
  attempt_count: number; max_attempts: number; claim_token: string; lease_expires_at: string;
}
export interface QueueWorkerResult {
  succeeded: number;
  retried: number;
  failed: number;
  idle: boolean;
}

/** Executes one bounded, project-isolated batch. Provider side effects are not enabled here. */
export async function runProjectQueueBatch(input: {
  db: D1QueueDatabase;
  projectId: string;
  agentIds: readonly string[];
  execute: (task: QueueWorkerTask) => Promise<unknown>;
  nowMs?: number;
  batchSize?: number;
}): Promise<QueueWorkerResult> {
  const batchSize = input.batchSize ?? 3;
  if (!Number.isSafeInteger(batchSize) || batchSize < 1 || batchSize > 3) throw new Error("Queue worker batch size must be between 1 and 3.");
  const queue = new D1TaskQueue(input.db);
  let succeeded = 0, retried = 0, failed = 0;
  for (let index = 0; index < batchSize; index++) {
    const task = await queue.claimNext({
      projectId: input.projectId,
      actorId: "system:queue-worker",
      nowMs: input.nowMs,
      agentIds: input.agentIds
    });
    if (!task) break;
    try {
      const result = await input.execute(task);
      if (result && typeof result === "object" && "status" in result) {
        const status = (result as { status?: unknown }).status;
        if (status !== "succeeded" && status !== "completed") {
          const safeStatus = typeof status === "string" && /^[a-z0-9_-]{1,32}$/i.test(status)
            ? status.toLowerCase()
            : "invalid";
          throw new Error("agent_result_not_successful:" + safeStatus);
        }
      }
      if (result && typeof result === "object" && "ok" in result && (result as { ok?: unknown }).ok === false) {
        throw new Error("agent_result_not_successful:ok_false");
      }
      const saved = await queue.complete({
        taskId: task.id,
        claimToken: task.claim_token,
        actorId: "system:queue-worker",
        projectId: input.projectId,
        result,
        nowMs: input.nowMs
      });
      if (!saved) throw new Error("task_lease_lost");
      succeeded++;
    } catch (error) {
      const errorCode = error instanceof Error ? error.message : "agent_execution_failed";
      const state = await queue.fail({
        taskId: task.id,
        claimToken: task.claim_token,
        actorId: "system:queue-worker",
        projectId: input.projectId,
        errorCode,
        retryable: true,
        nowMs: input.nowMs
      });
      if (state === "retry_queued") retried++;
      else if (state === "failed") failed++;
    }
  }
  return { succeeded, retried, failed, idle: succeeded + retried + failed === 0 };
}
