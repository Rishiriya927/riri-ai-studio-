const FINAL_SUCCESS = "succeeded";

export function evaluateDependencyWave(dependencies, resultByTaskId) {
  if (!Array.isArray(dependencies) || dependencies.length > 12) {
    return { ready: false, state: "blocked", reason: "invalid_dependencies" };
  }
  const waitingFor = [];
  const blockedBy = [];
  for (const taskId of dependencies) {
    if (typeof taskId !== "string" || !taskId.trim()) {
      return { ready: false, state: "blocked", reason: "invalid_dependency_id" };
    }
    const record = resultByTaskId?.[taskId];
    if (!record) {
      waitingFor.push(taskId);
      continue;
    }
    if (record.status !== FINAL_SUCCESS) {
      if (record.status === "failed" || record.status === "cancelled") blockedBy.push(taskId);
      else waitingFor.push(taskId);
    } else if (record.evidenceVerified !== true) {
      blockedBy.push(taskId);
    }
  }
  if (blockedBy.length) return { ready: false, state: "blocked", reason: "dependency_not_verified_success", blockedBy, waitingFor };
  if (waitingFor.length) return { ready: false, state: "waiting", reason: "dependencies_incomplete", waitingFor };
  return { ready: true, state: "ready", reason: null, waitingFor: [], blockedBy: [] };
}

export function canPersistTaskResult(currentStatus, nextStatus) {
  const transitions = {
    queued: ["running", "cancelled"],
    running: ["succeeded", "failed", "cancelled"],
    succeeded: [],
    failed: ["queued"],
    cancelled: []
  };
  return Object.prototype.hasOwnProperty.call(transitions, currentStatus) &&
    transitions[currentStatus].includes(nextStatus);
}
