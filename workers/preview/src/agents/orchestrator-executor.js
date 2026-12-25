import { validateAgentResult } from "./agent-result.js";
import { trustedOperationPolicyForAgent } from "./operation-policy.js";

// Executes an already-validated plan sequentially through a trusted injected
// executor. Action policy is re-derived here too; plan fields are not authority.
export async function executeOrchestratorPlan({ plan, executeTask }) {
  if (!plan || !Array.isArray(plan.tasks) || plan.tasks.length < 1 || plan.tasks.length > 12) {
    return { ok: false, error: "invalid_plan" };
  }
  if (typeof executeTask !== "function") return { ok: false, error: "executor_not_configured" };

  const byId = new Map();
  for (const task of plan.tasks) {
    if (!task || typeof task.taskId !== "string" || byId.has(task.taskId) ||
        typeof task.agentId !== "string" || typeof task.operationId !== "string" || typeof task.objective !== "string" ||
        !Array.isArray(task.dependsOn ?? [])) return { ok: false, error: "invalid_plan_task" };
    const policy = trustedOperationPolicyForAgent(task.agentId, task.operationId);
    if (!policy || (task.actionType !== undefined && task.actionType !== policy.actionType) ||
        (task.requiresApproval !== undefined && task.requiresApproval !== policy.requiresApproval)) return { ok: false, error: "task_operation_policy_mismatch" };
    byId.set(task.taskId, { ...task, actionType: policy.actionType, requiresApproval: policy.requiresApproval });
  }
  for (const task of plan.tasks) {
    if ((task.dependsOn ?? []).some(id => !byId.has(id) || id === task.taskId)) {
      return { ok: false, error: "invalid_plan_dependency" };
    }
  }

  const states = new Map(plan.tasks.map(task => [task.taskId, { status: "pending" }]));
  let remaining = plan.tasks.length;
  while (remaining > 0) {
    const ready = [];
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
      const policy = trustedOperationPolicyForAgent(task.agentId, task.operationId);
      if (!policy || policy.requiresApproval) {
        states.set(task.taskId, { status: "blocked", reason: "owner_approval_required" });
        remaining--;
        progressed = true;
        continue;
      }
      ready.push({ task, policy });
    }
    if (ready.length > 0) {
      const outcomes = await Promise.all(ready.map(async ({ task, policy }) => {
        try {
          const raw = await executeTask(Object.freeze({
            taskId: task.taskId,
            agentId: task.agentId,
            operationId: policy.operationId,
            objective: task.objective,
            actionType: policy.actionType
          }));
          const checked = validateAgentResult(raw);
          return checked.ok
            ? { taskId: task.taskId, state: { status: checked.value.status, result: checked.value } }
            : { taskId: task.taskId, state: { status: "failed", error: "invalid_agent_result" } };
        } catch {
          return { taskId: task.taskId, state: { status: "failed", error: "task_executor_failed" } };
        }
      }));
      for (const outcome of outcomes) {
        states.set(outcome.taskId, outcome.state);
        remaining--;
      }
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
