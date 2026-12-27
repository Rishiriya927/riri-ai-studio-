import { trustedOperationPolicyForAgent } from "./operation-policy.js";
// D1-backed queue repository. Call only after a server-side session has been verified.
export async function enqueueAgentTask(env, actorId, task, authorizeProject) {
  if (typeof actorId !== "string" || !actorId.trim()) {
    return { ok: false, status: 401, error: "authentication_required" };
  }
  if (!task || typeof task.agentId !== "string" || typeof task.operationId !== "string" || typeof task.objective !== "string" || typeof task.projectId !== "string" || !task.projectId.trim() ||
      typeof task.idempotencyKey !== "string" || !task.idempotencyKey.trim() || task.idempotencyKey.length > 256) {
    return { ok: false, status: 400, error: "invalid_task" };
  }
  const policy = trustedOperationPolicyForAgent(task.agentId, task.operationId);
  if (!policy || task.actionType !== policy.actionType || task.requiresApproval !== policy.requiresApproval) return { ok: false, status: 400, error: "invalid_task_operation" };
  // Approval-required operations must never enter the ordinary executable queue.
  // Until task creation and approval-request persistence are one atomic workflow,
  // reject them rather than leaving an unclaimable task without an owner decision.
  if (policy.requiresApproval) {
    return { ok: false, status: 409, error: "approval_workflow_unavailable" };
  }
  if (task.projectId) {
    if (typeof authorizeProject !== "function" || !(await authorizeProject(actorId, task.projectId))) {
      return { ok: false, status: 404, error: "project_not_found" };
    }
  }

  const agent = await env.RIRI6_DB.prepare(
    "SELECT id, enabled FROM agent_registry WHERE id = ?1"
  ).bind(task.agentId).first();

  if (!agent || agent.enabled !== 1) {
    return { ok: false, status: 409, error: "agent_not_enabled" };
  }

  const taskId = crypto.randomUUID();
  const workflowId = crypto.randomUUID();
  const auditId = crypto.randomUUID();
  const inputJson = JSON.stringify({ __ririTaskPolicy: { operationId: policy.operationId, actionType: policy.actionType, requiresApproval: policy.requiresApproval }, input: task.input ?? {} });
  const objective = task.objective.trim();
  const workflowType = "agent:" + task.agentId;

  try {
    await env.RIRI6_DB.batch([
      env.RIRI6_DB.prepare(
        "INSERT INTO agent_tasks (id, project_id, agent_id, objective, status, currency) VALUES (?1, ?2, ?3, ?4, 'queued', 'INR')"
      ).bind(taskId, task.projectId, task.agentId, objective),
      env.RIRI6_DB.prepare(
        "INSERT INTO workflow_runs (id, project_id, task_id, workflow_type, status, idempotency_key, input_json) VALUES (?1, ?2, ?3, ?4, 'queued', ?5, ?6)"
      ).bind(workflowId, task.projectId, taskId, workflowType, task.idempotencyKey, inputJson),
      env.RIRI6_DB.prepare(
        "INSERT INTO audit_logs (id, actor_id, action, target_type, target_id, detail_json) VALUES (?1, ?2, 'agent_task_queued', 'agent_task', ?3, ?4)"
      ).bind(auditId, actorId, taskId, JSON.stringify({ agentId: task.agentId, operationId: policy.operationId, actionType: policy.actionType, requiresApproval: policy.requiresApproval, workflowId }))
    ]);
    return { ok: true, status: 202, taskId, workflowId, state: "queued", deduplicated: false };
  } catch (error) {
    // The unique workflow_runs.idempotency_key is the durable deduplication guard.
    const existing = await env.RIRI6_DB.prepare(
      "SELECT w.id AS workflow_id, w.task_id, t.status FROM workflow_runs w LEFT JOIN agent_tasks t ON t.id = w.task_id WHERE w.idempotency_key = ?1"
    ).bind(task.idempotencyKey).first();
    if (existing) {
      return {
        ok: true,
        status: 200,
        taskId: existing.task_id,
        workflowId: existing.workflow_id,
        state: existing.status ?? "queued",
        deduplicated: true
      };
    }
    throw error;
  }
}
