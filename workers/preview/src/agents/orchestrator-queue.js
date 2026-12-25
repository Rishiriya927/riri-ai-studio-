import { validateOrchestratorPlan } from "./orchestrator-plan.js";

const MAX_PLAN_TASKS = 12;
// Only agents with trusted queue-consumer adapters may enter the durable queue.
// Specification-only agents remain visible in the catalog but must not create stuck tasks.
const QUEUE_RUNTIME_AGENT_IDS = new Set(["orchestrator", "developer", "github-ops", "cloudflare-ops"]);

export async function enqueueReadyPlanTasks({ plan, enqueueTask, projectId = null, inputByTaskId = {}, idempotencyKey }) {
  const checked = validateOrchestratorPlan(plan);
  if (!checked.ok) return { ok: false, status: 400, error: "invalid_orchestrator_plan", details: checked.errors };
  if (typeof enqueueTask !== "function") return { ok: false, status: 503, error: "queue_adapter_not_configured" };
  if (typeof idempotencyKey !== "string" || !idempotencyKey.trim() || idempotencyKey.length > 128) {
    return { ok: false, status: 400, error: "invalid_idempotency_key" };
  }
  if (typeof projectId !== "string" || !projectId.trim() || projectId.length > 128) {
    return { ok: false, status: 400, error: "invalid_project_id" };
  }
  if (!inputByTaskId || typeof inputByTaskId !== "object" || Array.isArray(inputByTaskId)) {
    return { ok: false, status: 400, error: "invalid_task_inputs" };
  }

  const queued = [];
  const blocked = [];
  const pending = [];
  for (const task of checked.value.tasks) {
    if (!QUEUE_RUNTIME_AGENT_IDS.has(task.agentId)) {
      blocked.push({ taskId: task.taskId, reason: "agent_runtime_not_available" });
      continue;
    }
    if (task.requiresApproval) {
      blocked.push({ taskId: task.taskId, reason: "owner_approval_required" });
      continue;
    }
    if (task.dependsOn.length > 0) {
      pending.push({ taskId: task.taskId, dependsOn: task.dependsOn });
      continue;
    }
    const input = inputByTaskId[task.taskId] ?? {};
    try {
      const result = await enqueueTask({
        agentId: task.agentId,
        operationId: task.operationId,
        actionType: task.actionType,
        requiresApproval: task.requiresApproval,
        objective: task.objective,
        input,
        projectId,
        idempotencyKey: idempotencyKey + ":" + task.taskId
      });
      if (!result || result.ok !== true) {
        return { ok: false, status: result?.status ?? 503, error: result?.error ?? "task_enqueue_failed", queued, blocked, pending };
      }
      queued.push({ taskId: task.taskId, agentId: task.agentId, operationId: task.operationId, taskIdInQueue: result.taskId, workflowId: result.workflowId, deduplicated: result.deduplicated === true });
    } catch {
      return { ok: false, status: 503, error: "task_enqueue_failed", queued, blocked, pending };
    }
  }
  return { ok: true, status: 202, summary: checked.value.summary, queued, blocked, pending };
}

// A dependent task is intentionally not queued until its prerequisites have
// evidence-backed completed results. The caller must re-submit the next plan
// wave with the same plan idempotency key after checking prerequisite results.
