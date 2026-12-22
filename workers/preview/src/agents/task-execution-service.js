import { taskRequiresApproval } from "./task-contract.js";
import { validateAgentResult } from "./agent-result.js";
import { persistTaskResult } from "./task-result-store.js";

// Runs only a task already claimed by a trusted queue consumer. Provider access
// is injected by the server; request data can never supply an executor.
export async function executeClaimedAgentTask({ env, task, actorId, executeAgent, now = () => new Date() }) {
  if (!task || typeof task !== "object" ||
      typeof task.taskId !== "string" || typeof task.workflowId !== "string" ||
      typeof task.agentId !== "string" || typeof task.objective !== "string" ||
      task.status !== "running") {
    return { ok: false, status: 400, error: "invalid_claimed_task" };
  }
  if (typeof actorId !== "string" || !actorId.trim() || actorId.length > 128) {
    return { ok: false, status: 400, error: "invalid_task_actor" };
  }
  if (taskRequiresApproval(task.actionType)) {
    return { ok: false, status: 409, error: "owner_approval_required" };
  }
  if (typeof executeAgent !== "function") {
    return { ok: false, status: 503, error: "agent_executor_unavailable" };
  }

  let result;
  try {
    result = await executeAgent(Object.freeze({
      taskId: task.taskId,
      workflowId: task.workflowId,
      agentId: task.agentId,
      objective: task.objective,
      input: task.input ?? {},
      actionType: task.actionType ?? "internal"
    }));
  } catch {
    result = {
      status: "failed",
      summary: "The trusted agent executor failed.",
      evidence: [],
      blockedReason: "agent_executor_failed"
    };
  }

  const checked = validateAgentResult(result);
  if (!checked.ok) {
    result = {
      status: "failed",
      summary: "The agent returned an invalid result.",
      evidence: [],
      blockedReason: "invalid_agent_result"
    };
  } else {
    result = checked.value;
  }

  let recordedAt;
  try {
    recordedAt = now().toISOString();
  } catch {
    return { ok: false, status: 500, error: "invalid_result_clock" };
  }
  return persistTaskResult(env, {
    taskId: task.taskId,
    workflowId: task.workflowId,
    agentId: task.agentId,
    actorId,
    result,
    recordedAt
  });
}
