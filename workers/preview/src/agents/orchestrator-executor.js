import { validateAgentResult } from "./agent-result.js";

const MAX_PARALLEL = 4;

// Executes only an already-validated plan through a trusted injected executor.
// Approval-gated tasks are never invoked here; an owner approval workflow must
// authorize them separately before a future execution path can run them.
export async function executeOrchestratorPlan({ plan, executeTask, maxParallel = 2 }) {
  if (!plan || !Array.isArray(plan.tasks) || plan.tasks.length < 1 || plan.tasks.length > 12) {
    return { ok: false, error: "invalid_plan" };
  }
  if (typeof executeTask !== "function") return { ok: false, error: "executor_not_configured" };
  if (!Number.isInteger(maxParallel) || maxParallel < 1 || maxParallel > MAX_PARALLEL) {
    return { ok: false, error: "invalid_parallel_limit" };
  }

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
  const results = [];
  let running = 0;

  async function run(task) {
    running++;
    states.set(task.taskId, { status: "running" });
    try {
      const raw = await executeTask(Object.freeze({
        taskId: task.taskId,
        agentId: task.agentId,
        objective: task.objective,
        actionType: task.actionType ?? "internal"
      }));
      const checked = validateAgentResult(raw);
      if (!checked.ok) {
        states.set(task.taskId, { status: "failed", error: "invalid_agent_result" });
      } else if (checked.value.status !== "completed") {
        states.set(task.taskId, { status: checked.value.status, result: checked.value });
      } else {
        states.set(task.taskId, { status: "completed", result: checked.value });
      }
    } catch {
      states.set(task.taskId, { status: "failed", error: "task_executor_failed" });
    } finally {
      running--;
    }
  }

  while (true) {
    let progressed = false;
    for (const task of plan.tasks) {
      if (running >= maxParallel) break;
      if (states.get(task.taskId).status !== "pending") continue;
      const deps = (task.dependsOn ?? []).map(id => states.get(id));
      if (deps.some(dep => ["failed", "blocked", "partial", "cancelled"].includes(dep.status))) {
        states.set(task.taskId, { status: "blocked", reason: "dependency_not_completed" });
        progressed = true;
        continue;
      }
      if (!deps.every(dep => dep.status === "completed")) continue;
      if (task.requiresApproval === true) {
        states.set(task.taskId, { status: "blocked", reason: "owner_approval_required" });
        progressed = true;
        continue;
      }
      // Start a bounded number of independent tasks. Promise is tracked until completion.
      const promise = run(task).then(() => { progressed = true; });
      pendingPromises.add(promise);
      progressed = true;
    }

    if (pendingPromises.size) {
      await Promise.race(pendingPromises);
      for (const promise of [...pendingPromises]) {
        // Settled promises are removed by their own completion marker below.
        if (settledPromises.has(promise)) {
          pendingPromises.delete(promise);
          settledPromises.delete(promise);
        }
      }
    } else {
      const pending = [...states.values()].some(state => state.status === "pending");
      if (!pending || !progressed) break;
    }
  }

  for (const task of plan.tasks) {
    const state = states.get(task.taskId);
    results.push({ taskId: task.taskId, agentId: task.agentId, ...state });
  }
  return {
    ok: true,
    summary: plan.summary ?? "",
    results,
    completed: results.filter(item => item.status === "completed").length,
    blocked: results.filter(item => item.status === "blocked").length,
    failed: results.filter(item => item.status === "failed").length
  };
}

const pendingPromises = new Set();
const settledPromises = new Set();
