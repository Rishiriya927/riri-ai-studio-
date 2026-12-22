const ALLOWED_ACTION = "agent_task_result_persisted";
const ALLOWED_TARGET = "agent_task";

export function validateTaskAuditRecord(record, ownerId, taskId) {
  if (!record || typeof record !== "object" || Array.isArray(record)) {
    return { ok: false, error: "invalid_audit_record" };
  }
  if (typeof ownerId !== "string" || !ownerId.trim() || typeof taskId !== "string" || !taskId.trim()) {
    return { ok: false, error: "invalid_audit_scope" };
  }
  if (record.actor_id !== ownerId || record.target_id !== taskId ||
      record.target_type !== ALLOWED_TARGET || record.action !== ALLOWED_ACTION) {
    return { ok: false, error: "audit_record_not_visible" };
  }
  let detail = null;
  if (typeof record.detail_json === "string") {
    try { detail = JSON.parse(record.detail_json); } catch { return { ok: false, error: "invalid_audit_detail" }; }
  } else {
    return { ok: false, error: "invalid_audit_detail" };
  }
  if (!detail || typeof detail !== "object" || Array.isArray(detail) ||
      typeof detail.workflowId !== "string" || typeof detail.agentId !== "string" ||
      !["completed", "partial", "blocked", "failed"].includes(detail.resultStatus)) {
    return { ok: false, error: "invalid_audit_detail" };
  }
  return {
    ok: true,
    value: {
      id: typeof record.id === "string" ? record.id : null,
      action: ALLOWED_ACTION,
      taskId,
      workflowId: detail.workflowId,
      agentId: detail.agentId,
      resultStatus: detail.resultStatus,
      createdAt: typeof record.created_at === "string" ? record.created_at : null
    }
  };
}
