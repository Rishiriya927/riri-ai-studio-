// Computes the next safe orchestration wave from verified prior task outcomes.
// This is a pure planner: it performs no database writes or provider calls.
const RUNTIME_AGENT_IDS = new Set(["developer", "github-ops", "cloudflare-ops"]);
const TERMINAL_FAILURES = new Set(["failed", "blocked", "partial", "cancelled"]);

function isVerifiedCompletion(result) {
  if (result?.status === "completed") return true;
  return result?.status === "succeeded" && result?.result?.status === "completed" &&
    Array.isArray(result.result.evidence) && result.result.evidence.length > 0;
}

export function resolveNextOrchestratorWave({ plan, results = [] } = {}) {
  if (!plan || !Array.isArray(plan.tasks) || plan.tasks.length < 1 || plan.tasks.length > 12 ||
      !Array.isArray(results) || results.length > 12) {
    return { ok: false, error: "invalid_orchestrator_wave_input" };
  }

  const taskIds = new Set();
  for (const task of plan.tasks) {
    if (!task || typeof task.taskId !== "string" || !task.taskId.trim() ||
        taskIds.has(task.taskId) || !Array.isArray(task.dependsOn ?? [])) {
      return { ok: false, error: "invalid_orchestrator_plan_task" };
    }
    taskIds.add(task.taskId);
  }

  const byId = new Map();
  for (const result of results) {
    if (!result || typeof result.taskId !== "string" || !taskIds.has(result.taskId) ||
        !["completed", "succeeded", "failed", "blocked", "partial", "cancelled"].includes(result.status) ||
        (result.status === "succeeded" && !isVerifiedCompletion(result)) ||
        byId.has(result.taskId)) {
      return { ok: false, error: "invalid_orchestrator_task_result" };
    }
    byId.set(result.taskId, result);
  }

  for (const task of plan.tasks) {
    if ((task.dependsOn ?? []).some(id => typeof id !== "string" || !taskIds.has(id) || id === task.taskId)) {
      return { ok: false, error: "invalid_orchestrator_dependency" };
    }
  }

  const ready = [];
  const pending = [];
  const blocked = [];
  for (const task of plan.tasks) {
    if (byId.has(task.taskId)) continue;
    if (!RUNTIME_AGENT_IDS.has(task.agentId)) {
      blocked.push({ taskId: task.taskId, reason: "agent_runtime_not_available" });
      continue;
    }
    if (task.requiresApproval === true) {
      blocked.push({ taskId: task.taskId, reason: "owner_approval_required" });
      continue;
    }
    const dependencies = task.dependsOn ?? [];
    const failedDependency = dependencies.find(id => TERMINAL_FAILURES.has(byId.get(id)?.status));
    if (failedDependency) {
      blocked.push({ taskId: task.taskId, reason: "dependency_not_completed", dependencyTaskId: failedDependency });
      continue;
    }
    if (dependencies.every(id => isVerifiedCompletion(byId.get(id)))) {
      ready.push(task);
    } else {
      pending.push({ taskId: task.taskId, dependsOn: dependencies });
    }
  }
  return { ok: true, ready, pending, blocked };
}
