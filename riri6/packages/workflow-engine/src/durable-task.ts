export type DurableTaskStatus = "draft" | "queued" | "running" | "waiting_approval" | "succeeded" | "failed" | "cancelled";
export interface DurableTaskRecord {
  id: string; workflowId: string; agentId: string; status: DurableTaskStatus;
  idempotencyKey: string; attempt: number; maxAttempts: number; dependencies: string[];
  createdAt: string; updatedAt: string; errorCode?: string;
}
const allowed: Record<DurableTaskStatus, DurableTaskStatus[]> = {
  draft: ["queued", "cancelled"],
  queued: ["running", "cancelled"],
  running: ["waiting_approval", "succeeded", "failed", "cancelled"],
  waiting_approval: ["queued", "cancelled"],
  succeeded: [], failed: ["queued"], cancelled: []
};
export function validateDurableTask(task: DurableTaskRecord): void {
  if (![task.id,task.workflowId,task.agentId,task.idempotencyKey].every(v=>v.trim())) throw new Error("Task identity and idempotency key are required");
  if (!Number.isSafeInteger(task.attempt) || task.attempt < 0 || !Number.isSafeInteger(task.maxAttempts) || task.maxAttempts < 1 || task.attempt > task.maxAttempts) throw new Error("Task attempt counters are invalid");
  if (new Set(task.dependencies).size !== task.dependencies.length || task.dependencies.includes(task.id)) throw new Error("Task dependencies must be unique and cannot include itself");
  if (!Number.isFinite(Date.parse(task.createdAt)) || !Number.isFinite(Date.parse(task.updatedAt))) throw new Error("Task timestamps must be valid");
}
export function transitionDurableTask(task: DurableTaskRecord, next: DurableTaskStatus, now = new Date().toISOString()): DurableTaskRecord {
  validateDurableTask(task);
  if (!allowed[task.status].includes(next)) throw new Error(`Invalid task transition: ${task.status} -> ${next}`);
  if (next === "queued" && task.status === "failed" && task.attempt >= task.maxAttempts) throw new Error("Task retry limit reached");
  return { ...task, status: next, attempt: next === "running" ? task.attempt + 1 : task.attempt, updatedAt: now };
}
export function assertDependenciesSucceeded(task: DurableTaskRecord, statuses: Map<string, DurableTaskStatus>): void {
  for (const dependency of task.dependencies) {
    if (statuses.get(dependency) !== "succeeded") throw new Error(`Dependency is not complete: ${dependency}`);
  }
}
