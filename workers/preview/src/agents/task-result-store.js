import { createTaskResultEnvelope } from "./task-result-envelope.js";

function changedRows(result) {
  return result?.meta?.changes ?? result?.results?.[0]?.meta?.changes ?? 0;
}

export async function persistTaskResult(env, { taskId, workflowId, projectId, agentId, actorId, claimToken, leaseExpiresAt, result, recordedAt }) {
  if (!env?.RIRI6_DB || typeof env.RIRI6_DB.batch !== "function" || typeof env.RIRI6_DB.prepare !== "function") {
    return { ok: false, status: 503, error: "result_store_unavailable" };
  }
  if (typeof projectId !== "string" || !projectId.trim() || projectId.length > 128) {
    return { ok: false, status: 400, error: "invalid_result_project" };
  }
  if (typeof actorId !== "string" || !actorId.trim() || actorId.length > 128) {
    return { ok: false, status: 400, error: "invalid_result_actor" };
  }
  if (typeof claimToken !== "string" || !claimToken.trim() || claimToken.length > 128 ||
      typeof leaseExpiresAt !== "string" || !Number.isFinite(Date.parse(leaseExpiresAt)) ||
      !Number.isFinite(Date.parse(recordedAt)) || Date.parse(leaseExpiresAt) <= Date.parse(recordedAt)) {
    return { ok: false, status: 409, error: "task_claim_fence_invalid_or_expired" };
  }
  const envelope = createTaskResultEnvelope({ taskId, workflowId, agentId, result, recordedAt });
  if (!envelope.ok) return { ok: false, status: 400, error: "invalid_task_result", details: envelope.errors };

  try {
    const auditId = crypto.randomUUID();
    const writes = await env.RIRI6_DB.batch([
      env.RIRI6_DB.prepare(
        "UPDATE workflow_runs SET status=?1, result_json=?2, error_code=?3, finished_at=?4, updated_at=?4 WHERE id=?5 AND task_id=?6 AND status='running' AND EXISTS (SELECT 1 FROM agent_tasks WHERE id=?6 AND project_id=?7 AND status='running' AND claim_token=?8 AND lease_expires_at=?9 AND lease_expires_at>?4)"
      ).bind(
        envelope.value.taskStatus,
        envelope.serialized,
        result.status === "failed" ? "agent_result_failed" : null,
        result.status === "partial" ? null : recordedAt,
        workflowId,
        taskId,
        projectId,
        claimToken,
        leaseExpiresAt
      ),
      env.RIRI6_DB.prepare(
        "UPDATE agent_tasks SET status=?1, result_json=?2, updated_at=?3, claim_token=NULL, lease_expires_at=NULL WHERE id=?4 AND project_id=?5 AND status='running' AND claim_token=?7 AND lease_expires_at=?8 AND lease_expires_at>?3 AND EXISTS (SELECT 1 FROM workflow_runs WHERE id=?6 AND task_id=?4 AND status=?1)"
      ).bind(envelope.value.taskStatus, envelope.serialized, recordedAt, taskId, projectId, workflowId, claimToken, leaseExpiresAt),
      env.RIRI6_DB.prepare(
        "INSERT INTO audit_logs (id, actor_id, action, target_type, target_id, detail_json, created_at) SELECT ?1, ?2, 'agent_task_result_persisted', 'agent_task', ?3, ?4, ?5 WHERE EXISTS (SELECT 1 FROM agent_tasks t JOIN workflow_runs w ON w.task_id=t.id WHERE t.id=?3 AND t.project_id=?6 AND t.status=?7 AND t.claim_token IS NULL AND t.lease_expires_at IS NULL AND w.id=?8 AND w.status=?7)"
      ).bind(auditId, actorId, taskId, JSON.stringify({ workflowId, projectId, agentId, resultStatus: result.status }), recordedAt, projectId, envelope.value.taskStatus, workflowId),
      env.RIRI6_DB.prepare(
        "UPDATE orchestrator_plan_tasks SET state=?1, result_json=?2, updated_at=?3 WHERE agent_task_id=?4 AND state IN ('queued','running') AND EXISTS (SELECT 1 FROM orchestrator_plans p WHERE p.id=orchestrator_plan_tasks.plan_id AND p.project_id=?5)"
      ).bind(envelope.value.taskStatus, envelope.serialized, recordedAt, taskId, projectId)
    ]);
    if (!Array.isArray(writes) || writes.length !== 4 || writes.some(item => item?.success === false)) {
      return { ok: false, status: 503, error: "result_store_write_failed" };
    }
    const workflowChanges = changedRows(writes[0]);
    const taskChanges = changedRows(writes[1]);
    const auditChanges = changedRows(writes[2]);
    const planTaskChanges = changedRows(writes[3]);
    if (taskChanges !== 1 || workflowChanges !== 1 || auditChanges !== 1) {
      return { ok: false, status: 409, error: "task_state_conflict", taskChanges, workflowChanges, auditChanges };
    }
    return { ok: true, status: 200, taskId, workflowId, state: envelope.value.taskStatus, auditId, planTaskUpdated: planTaskChanges === 1 };
  } catch {
    return { ok: false, status: 503, error: "result_store_unavailable" };
  }
}
