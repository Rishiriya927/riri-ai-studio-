import { executeApprovedAction, fingerprintApprovalAction } from "./approval-execution-gate.js";
import { trustedOperationPolicyForAgent } from "./operation-policy.js";

function validId(value) {
  return typeof value === "string" && value.trim().length > 0 && value.length <= 128;
}

function safeResult(result, status, recordedAt) {
  const summary = typeof result?.result?.summary === "string"
    ? result.result.summary.slice(0, 1200)
    : status === "succeeded" ? "Approved task completed." : "Approved task execution failed.";
  return JSON.stringify({
    status: status === "succeeded" ? "completed" : "failed",
    summary,
    evidence: Array.isArray(result?.result?.evidence)
      ? result.result.evidence.slice(0, 20).filter(item =>
          item && ["source", "test", "artifact", "log"].includes(item.kind) &&
          typeof item.reference === "string" && item.reference.length <= 128)
      : [],
    recordedAt
  });
}

// Approval-required task dispatcher. It re-derives the operation from the
// persisted trusted policy envelope, verifies the immutable action fingerprint,
// then consumes the approval immediately before invoking the registered executor.
// The caller must supply an operation-specific executor; no generic shell or
// arbitrary URL/file-write capability is exposed here.
export async function executeApprovedTask(env, {
  approvalId, actorId, projectId, execute, now = new Date().toISOString()
}) {
  if (!env?.RIRI6_DB || typeof env.RIRI6_DB.prepare !== "function" ||
      typeof env.RIRI6_DB.batch !== "function" ||
      !validId(approvalId) || !validId(actorId) || !validId(projectId) ||
      typeof execute !== "function" || !Number.isFinite(Date.parse(now))) {
    return { ok: false, status: 400, error: "invalid_approved_task_execution" };
  }

  let row;
  try {
    row = await env.RIRI6_DB.prepare(
      "SELECT a.id AS approval_id, a.status AS approval_status, a.action_type, a.details, a.target_id, a.request_fingerprint, a.expires_at, a.budget_limit_minor, a.budget_currency, a.consumed_at, t.id AS task_id, t.project_id, t.agent_id, t.objective, t.status AS task_status, w.id AS workflow_id, w.status AS workflow_status, w.input_json FROM approvals a JOIN agent_tasks t ON t.id=a.task_id JOIN workflow_runs w ON w.task_id=t.id WHERE a.id=?1 AND t.project_id=?2 AND EXISTS (SELECT 1 FROM project_owners po WHERE po.project_id=t.project_id AND po.owner_id=?3 AND po.role='owner') LIMIT 1"
    ).bind(approvalId, projectId, actorId).first();
  } catch {
    return { ok: false, status: 503, error: "approved_task_lookup_unavailable" };
  }
  if (!row) return { ok: false, status: 404, error: "approved_task_not_found" };
  if (row.approval_status !== "approved" || row.consumed_at !== null ||
      row.task_status !== "queued" || row.workflow_status !== "queued" ||
      !Number.isFinite(Date.parse(row.expires_at)) || Date.parse(row.expires_at) <= Date.parse(now)) {
    return { ok: false, status: 409, error: "approved_task_not_ready_or_already_consumed" };
  }

  let workflow;
  let action;
  try {
    workflow = JSON.parse(row.input_json);
    action = JSON.parse(row.details);
  } catch {
    return { ok: false, status: 409, error: "approved_task_payload_invalid" };
  }
  const operationId = workflow?.__ririTaskPolicy?.operationId;
  const policy = trustedOperationPolicyForAgent(row.agent_id, operationId);
  if (!policy || policy.requiresApproval !== true || policy.actionType !== row.action_type ||
      workflow.__ririTaskPolicy.actionType !== policy.actionType ||
      workflow.__ririTaskPolicy.requiresApproval !== true ||
      row.target_id !== row.project_id ||
      !action || typeof action !== "object" || Array.isArray(action) ||
      action.operationId !== operationId || action.objective !== row.objective ||
      JSON.stringify(action.input ?? {}) !== JSON.stringify(workflow.input ?? {})) {
    return { ok: false, status: 409, error: "approved_task_policy_or_payload_mismatch" };
  }
  let fingerprint;
  try {
    fingerprint = await fingerprintApprovalAction({
      actionType: policy.actionType, targetId: row.project_id, action
    });
  } catch {
    return { ok: false, status: 409, error: "approved_task_fingerprint_invalid" };
  }
  if (fingerprint !== row.request_fingerprint) {
    return { ok: false, status: 409, error: "approved_task_fingerprint_mismatch" };
  }

  const executed = await executeApprovedAction(env, {
    approvalId, actorId, actionType: policy.actionType, targetId: row.project_id,
    action, budgetLimitMinor: row.budget_limit_minor ?? null,
    budgetCurrency: row.budget_currency ?? null, actualCostMinor: 0, now
  }, execute);
  const finalState = executed.ok ? "succeeded" : "failed";
  const resultJson = safeResult(executed, finalState, now);
  const errorCode = executed.ok ? null : "approved_task_execution_failed";
  try {
    const writes = await env.RIRI6_DB.batch([
      env.RIRI6_DB.prepare(
        "UPDATE workflow_runs SET status=?1, result_json=?2, error_code=?3, finished_at=?4, updated_at=?4 WHERE id=?5 AND task_id=?6 AND status='queued' AND EXISTS (SELECT 1 FROM approvals WHERE id=?7 AND consumed_at=?4 AND executed_by=?8)"
      ).bind(finalState, resultJson, errorCode, now, row.workflow_id, row.task_id, approvalId, actorId),
      env.RIRI6_DB.prepare(
        "UPDATE agent_tasks SET status=?1, result_json=?2, updated_at=?3 WHERE id=?4 AND project_id=?5 AND status='queued' AND EXISTS (SELECT 1 FROM workflow_runs WHERE id=?6 AND task_id=?4 AND status=?1 AND result_json=?2)"
      ).bind(finalState, resultJson, now, row.task_id, projectId, row.workflow_id),
      env.RIRI6_DB.prepare(
        "INSERT INTO audit_logs (id, actor_id, action, target_type, target_id, detail_json, created_at) SELECT ?1, ?2, ?3, 'agent_task', ?4, ?5, ?6 WHERE EXISTS (SELECT 1 FROM agent_tasks WHERE id=?4 AND project_id=?7 AND status=?8 AND result_json=?5)"
      ).bind(crypto.randomUUID(), actorId, "agent_task_approved_execution_" + finalState,
        row.task_id, JSON.stringify({ approvalId, workflowId: row.workflow_id, state: finalState }), now,
        projectId, finalState)
    ]);
    if (!Array.isArray(writes) || writes.length !== 3 ||
        writes.some(item => item?.success === false) ||
        writes.some(item => (item?.meta?.changes ?? 0) !== 1)) {
      return { ok: false, status: 409, error: "approved_task_state_persist_conflict", approvalConsumed: true };
    }
  } catch {
    return { ok: false, status: 503, error: "approved_task_state_persist_unavailable", approvalConsumed: true };
  }
  return {
    ok: executed.ok, status: executed.ok ? 200 : 500,
    approvalId, taskId: row.task_id, workflowId: row.workflow_id,
    state: finalState, error: executed.error
  };
}
