import { trustedOperationPolicyForAgent } from "./operation-policy.js";
import { fingerprintApprovalAction } from "./approval-execution-gate.js";

// D1-backed queue repository. Call only after a server-side session has been verified.
// Approval-required work is persisted atomically as a non-claimable task, workflow,
// approval request, approval event and audit record.
export async function enqueueAgentTask(env, actorId, task, authorizeProject) {
  if (typeof actorId !== "string" || !actorId.trim()) {
    return { ok: false, status: 401, error: "authentication_required" };
  }
  if (!task || typeof task.agentId !== "string" || typeof task.operationId !== "string" || typeof task.objective !== "string" || typeof task.projectId !== "string" || !task.projectId.trim() ||
      typeof task.idempotencyKey !== "string" || !task.idempotencyKey.trim() || task.idempotencyKey.length > 256) {
    return { ok: false, status: 400, error: "invalid_task" };
  }
  const policy = trustedOperationPolicyForAgent(task.agentId, task.operationId);
  if (!policy || task.actionType !== policy.actionType || task.requiresApproval !== policy.requiresApproval) {
    return { ok: false, status: 400, error: "invalid_task_operation" };
  }
  if (typeof authorizeProject !== "function" || !(await authorizeProject(actorId, task.projectId))) {
    return { ok: false, status: 404, error: "project_not_found" };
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
  const now = new Date().toISOString();
  const input = task.input ?? {};
  const inputJson = JSON.stringify({
    __ririTaskPolicy: { operationId: policy.operationId, actionType: policy.actionType, requiresApproval: policy.requiresApproval },
    input
  });
  const objective = task.objective.trim();
  const workflowType = "agent:" + task.agentId;
  const awaitingApproval = policy.requiresApproval;
  let approvalId = null;
  let requestFingerprint = null;
  let expiresAt = null;
  let actionDetails = null;

  if (awaitingApproval) {
    // The action is derived from the validated server policy and immutable task
    // payload. Client metadata cannot select a different action type or target.
    const action = { operationId: policy.operationId, objective, input };
    const targetId = task.projectId;
    try {
      requestFingerprint = await fingerprintApprovalAction({
        actionType: policy.actionType, targetId, action
      });
      actionDetails = JSON.stringify(action);
    } catch {
      return { ok: false, status: 400, error: "invalid_approval_action" };
    }
    approvalId = crypto.randomUUID();
    expiresAt = new Date(Date.parse(now) + 24 * 60 * 60 * 1000).toISOString();
  }

  const taskStatus = awaitingApproval ? "awaiting_approval" : "queued";
  const workflowStatus = awaitingApproval ? "waiting_approval" : "queued";
  const auditAction = awaitingApproval ? "agent_task_approval_requested" : "agent_task_queued";
  const auditDetail = JSON.stringify({
    agentId: task.agentId, operationId: policy.operationId,
    actionType: policy.actionType, requiresApproval: policy.requiresApproval,
    workflowId, ...(approvalId ? { approvalId, requestFingerprint } : {})
  });

  try {
    const statements = [
      env.RIRI6_DB.prepare(
        "INSERT INTO agent_tasks (id, project_id, agent_id, objective, status, currency) VALUES (?1, ?2, ?3, ?4, ?5, 'INR')"
      ).bind(taskId, task.projectId, task.agentId, objective, taskStatus),
      env.RIRI6_DB.prepare(
        "INSERT INTO workflow_runs (id, project_id, task_id, workflow_type, status, idempotency_key, input_json) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)"
      ).bind(workflowId, task.projectId, taskId, workflowType, workflowStatus, task.idempotencyKey, inputJson)
    ];
    if (awaitingApproval) {
      statements.push(
        env.RIRI6_DB.prepare(
          "INSERT INTO approvals (id, task_id, action_kind, reason, status, requested_at, action_type, title, details, target_id, request_fingerprint, expires_at, budget_limit_minor, budget_currency) VALUES (?1, ?2, ?3, ?4, 'pending', ?5, ?6, ?7, ?8, ?9, ?10, ?11, NULL, NULL)"
        ).bind(approvalId, taskId, policy.actionType, objective, now, policy.actionType,
          (task.agentId + ": " + objective).slice(0, 256), actionDetails,
          task.projectId, requestFingerprint, expiresAt),
        env.RIRI6_DB.prepare(
          "INSERT INTO approval_events (id, approval_id, event_type, actor_id, detail_json, created_at) VALUES (?1, ?2, 'requested', ?3, ?4, ?5)"
        ).bind(crypto.randomUUID(), approvalId, actorId,
          JSON.stringify({ taskId, actionType: policy.actionType, targetId: task.projectId, requestFingerprint }), now)
      );
    }
    statements.push(
      env.RIRI6_DB.prepare(
        "INSERT INTO audit_logs (id, actor_id, action, target_type, target_id, detail_json) VALUES (?1, ?2, ?3, 'agent_task', ?4, ?5)"
      ).bind(auditId, actorId, auditAction, taskId, auditDetail)
    );
    const writes = await env.RIRI6_DB.batch(statements);
    if (!Array.isArray(writes) || writes.length !== statements.length ||
        writes.some(item => item?.success === false) ||
        writes.some(item => item?.meta?.changes !== undefined && item.meta.changes !== 1)) {
      return { ok: false, status: 503, error: "task_queue_write_failed" };
    }
    return {
      ok: true, status: 202, taskId, workflowId, state: taskStatus,
      approvalId, approvalStatus: approvalId ? "pending" : undefined,
      requestFingerprint, expiresAt, deduplicated: false
    };
  } catch {
    // The unique workflow_runs.idempotency_key is the durable deduplication guard.
    const existing = await env.RIRI6_DB.prepare(
      "SELECT w.id AS workflow_id, w.project_id AS workflow_project_id, w.input_json, t.id AS task_id, t.project_id AS task_project_id, t.agent_id, t.objective, t.status, a.id AS approval_id, a.status AS approval_status, a.request_fingerprint, a.expires_at FROM workflow_runs w LEFT JOIN agent_tasks t ON t.id = w.task_id LEFT JOIN approvals a ON a.task_id=t.id AND a.status IN ('pending','approved','rejected','expired') WHERE w.idempotency_key = ?1"
    ).bind(task.idempotencyKey).first();
    if (existing) {
      // An idempotency-key collision is safe only for the exact same immutable
      // project, agent, objective, and serialized input. Never return another
      // owner's or another task's queue record as a successful retry.
      const sameRequest = existing.workflow_project_id === task.projectId &&
        existing.task_project_id === task.projectId &&
        existing.agent_id === task.agentId &&
        existing.objective === objective &&
        existing.input_json === inputJson &&
        Boolean(existing.task_id) && Boolean(existing.workflow_id);
      const sameApprovalState = !awaitingApproval ||
        (Boolean(existing.approval_id) && existing.request_fingerprint === requestFingerprint);
      if (!sameRequest || !sameApprovalState) {
        return { ok: false, status: 409, error: "task_idempotency_conflict" };
      }
      return {
        ok: true, status: 200, taskId: existing.task_id,
        workflowId: existing.workflow_id, state: existing.status ?? "queued",
        approvalId: existing.approval_id ?? null,
        approvalStatus: existing.approval_status ?? null,
        requestFingerprint: existing.request_fingerprint ?? null,
        expiresAt: existing.expires_at ?? null,
        deduplicated: true
      };
    }
    throw new Error("task_queue_write_failed");
  }
}
