import { validateAgentResult } from "./agent-result.js";

// Executes an already-validated plan sequentially through a trusted injected
// executor. Approval-gated tasks are never invoked by this module.
export async function executeOrchestratorPlan({ plan, executeTask }) {
  if (!plan || !Array.isArray(plan.tasks) || plan.tasks.length < 1 || plan.tasks.length > 12) {
    return { ok: false, error: "invalid_plan" };
  }
  if (typeof executeTask !== "function") return { ok: false, error: "executor_not_configured" };

  const byId = new Map();
  for (const task of plan.tasks) {
    if (!task || typeof task.taskId !== "string" || byId.has(task.taskId) ||
        typeof task.agentId !== "string" || typeof task.objective !== "string" ||
        !Array.isArray(task.dependsOn ?? [])) return { ok: false, error: "invalid_plan_task" };
    byId.set(task.taskId, task);
  }
  for (const task of plan.tasks) {
    if ((task.dependsOn ?? []).some(id => !byId.has(id) || id === task.taskId)) {
      return { ok: false, error: "invalid_plan_dependency" };
    }
  }

  const states = new Map(plan.tasks.map(task => [task.taskId, { status: "pending" }]));
  let remaining = plan.tasks.length;

  // Each pass makes progress by executing a ready task or blocking one whose
  // prerequisite did not complete. No detached promises or unbounded fan-out.
  while (remaining > 0) {
    let progressed = false;
    for (const task of plan.tasks) {
      if (states.get(task.taskId).status !== "pending") continue;
      const deps = (task.dependsOn ?? []).map(id => states.get(id));
      if (deps.some(dep => ["failed", "blocked", "partial", "cancelled"].includes(dep.status))) {
        states.set(task.taskId, { status: "blocked", reason: "dependency_not_completed" });
        remaining--;
        progressed = true;
        continue;
      }
      if (!deps.every(dep => dep.status === "completed")) continue;
      if (task.requiresApproval === true) {
        states.set(task.taskId, { status: "blocked", reason: "owner_approval_required" });
        remaining--;
        progressed = true;
        continue;
      }
      try {
        const raw = await executeTask(Object.freeze({
          taskId: task.taskId,
          agentId: task.agentId,
          objective: task.objective,
          actionType: task.actionType ?? "internal"
        }));
        const checked = validateAgentResult(raw);
        if (!checked.ok) states.set(task.taskId, { status: "failed", error: "invalid_agent_result" });
        else states.set(task.taskId, { status: checked.value.status, result: checked.value });
      } catch {
        states.set(task.taskId, { status: "failed", error: "task_executor_failed" });
      }
      remaining--;
      progressed = true;
    }
    if (!progressed) return { ok: false, error: "plan_dependency_cycle_or_unresolved_dependency" };
  }

  const results = plan.tasks.map(task => ({
    taskId: task.taskId,
    agentId: task.agentId,
    ...states.get(task.taskId)
  }));
  return {
    ok: true,
    summary: typeof plan.summary === "string" ? plan.summary : "",
    results,
    completed: results.filter(item => item.status === "completed").length,
    blocked: results.filter(item => item.status === "blocked").length,
    failed: results.filter(item => item.status === "failed").length
  };
}
