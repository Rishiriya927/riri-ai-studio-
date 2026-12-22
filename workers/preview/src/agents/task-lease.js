export const TASK_LEASE_POLICY = Object.freeze({
  leaseDurationMs: 2 * 60 * 1000,
  maxAttempts: 3
});

export function createTaskLease(nowMs = Date.now(), durationMs = TASK_LEASE_POLICY.leaseDurationMs) {
  if (!Number.isFinite(nowMs) || nowMs < 0) throw new TypeError("invalid_lease_clock");
  if (!Number.isInteger(durationMs) || durationMs < 1_000 || durationMs > 15 * 60 * 1000) {
    throw new TypeError("invalid_lease_duration");
  }
  return {
    claimToken: crypto.randomUUID(),
    leaseExpiresAt: new Date(nowMs + durationMs).toISOString()
  };
}

export function canRecoverExpiredTask(task, nowMs = Date.now()) {
  if (!task || typeof task !== "object" || !Number.isFinite(nowMs)) return false;
  if (task.status !== "running") return false;
  const attempts = Number(task.attempt_count);
  if (!Number.isInteger(attempts) || attempts < 0 || attempts >= TASK_LEASE_POLICY.maxAttempts) return false;
  if (typeof task.lease_expires_at !== "string") return false;
  const expiresAt = Date.parse(task.lease_expires_at);
  return Number.isFinite(expiresAt) && expiresAt <= nowMs;
}

export function canStartQueuedTask(task) {
  const attempts = Number(task?.attempt_count ?? 0);
  return Boolean(task && task.status === "queued" &&
    Number.isInteger(attempts) && attempts >= 0 &&
    attempts < TASK_LEASE_POLICY.maxAttempts);
}
