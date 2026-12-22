import { AGENTS } from "./registry.js";
import { taskRequiresApproval } from "./task-contract.js";

const AGENT_IDS = new Set(AGENTS.map(agent => agent.id));
const MAX_TASKS = 12;
const MAX_OBJECTIVE = 1200;
const ID = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/;

export function validateOrchestratorPlan(value) {
  const errors = [];
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return { ok: false, errors: ["plan_must_be_object"] };
  }
  const allowed = new Set(["summary", "tasks"]);
  for (const key of Object.keys(value)) if (!allowed.has(key)) errors.push("unknown_plan_field:" + key);
  if (typeof value.summary !== "string" || !value.summary.trim() || value.summary.length > 2000) errors.push("invalid_plan_summary");
  if (!Array.isArray(value.tasks) || value.tasks.length === 0 || value.tasks.length > MAX_TASKS) {
    errors.push("invalid_task_count");
    return { ok: false, errors };
  }

  const seen = new Set();
  const tasks = [];
  for (let index = 0; index < value.tasks.length; index++) {
    const task = value.tasks[index];
    const path = "tasks[" + index + "]";
    if (!task || typeof task !== "object" || Array.isArray(task)) { errors.push("invalid_task:" + path); continue; }
    const fields = new Set(["taskId", "agentId", "objective", "dependsOn", "actionType", "requiresApproval"]);
    for (const key of Object.keys(task)) if (!fields.has(key)) errors.push("unknown_task_field:" + path + "." + key);
    if (typeof task.taskId !== "string" || !ID.test(task.taskId)) errors.push("invalid_task_id:" + path);
    else if (seen.has(task.taskId)) errors.push("duplicate_task_id:" + task.taskId);
    else seen.add(task.taskId);
    if (typeof task.agentId !== "string" || !AGENT_IDS.has(task.agentId)) errors.push("unknown_agent:" + path);
    if (typeof task.objective !== "string" || !task.objective.trim() || task.objective.length > MAX_OBJECTIVE) errors.push("invalid_task_objective:" + path);
    if (task.dependsOn !== undefined && (!Array.isArray(task.dependsOn) || task.dependsOn.length > MAX_TASKS || !task.dependsOn.every(id => typeof id === "string" && ID.test(id)))) errors.push("invalid_dependencies:" + path);
    if (task.actionType !== undefined && (typeof task.actionType !== "string" || task.actionType.length > 64)) errors.push("invalid_action_type:" + path);
    const approval = typeof task.actionType === "string" && taskRequiresApproval(task.actionType);
    if (task.requiresApproval !== undefined && typeof task.requiresApproval !== "boolean") errors.push("invalid_approval_flag:" + path);
    if (approval && task.requiresApproval !== true) errors.push("approval_flag_required:" + path);
    tasks.push(task);
  }

  for (const task of tasks) {
    if (!Array.isArray(task.dependsOn ?? [])) continue;
    for (const dependency of task.dependsOn ?? []) {
      if (!seen.has(dependency)) errors.push("unknown_dependency:" + task.taskId + ":" + dependency);
      if (dependency === task.taskId) errors.push("self_dependency:" + task.taskId);
    }
  }

  const byId = new Map(tasks.filter(task => typeof task?.taskId === "string").map(task => [task.taskId, task]));
  const visiting = new Set();
  const visited = new Set();
  function visit(id) {
    if (visiting.has(id)) { errors.push("dependency_cycle"); return; }
    if (visited.has(id)) return;
    visiting.add(id);
    const task = byId.get(id);
    for (const dependency of task?.dependsOn ?? []) if (byId.has(dependency)) visit(dependency);
    visiting.delete(id);
    visited.add(id);
  }
  for (const id of byId.keys()) visit(id);

  if (errors.length) return { ok: false, errors: [...new Set(errors)] };
  return {
    ok: true,
    value: {
      summary: value.summary.trim(),
      tasks: tasks.map(task => ({
        taskId: task.taskId,
        agentId: task.agentId,
        objective: task.objective.trim(),
        dependsOn: task.dependsOn ?? [],
        actionType: task.actionType ?? "internal",
        requiresApproval: task.requiresApproval === true || taskRequiresApproval(task.actionType)
      }))
    }
  };
}
