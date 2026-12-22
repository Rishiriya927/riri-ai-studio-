import { createTaskResultEnvelope } from "./task-result-envelope.js";

function changedRows(result) {
  return result?.meta?.changes ?? result?.results?.[0]?.meta?.changes ?? 0;
}

export async function persistTaskResult(env, { taskId, workflowId, agentId, result, recordedAt }) {
  if (!env?.RIRI6_DB || typeof env.RIRI6_DB.batch !== "function" || typeof env.RIRI6_DB.prepare !== "function") {
    return { ok: false, status: 503, error: "result_store_unavailable" };
  }
  const envelope = createTaskResultEnvelope({ taskId, workflowId, agentId, result, recordedAt });
  if (!envelope.ok) return { ok: false, status: 400, error: "invalid_task_result", details: envelope.errors };

  try {
    const writes = await env.RIRI6_DB.batch([
      env.RIRI6_DB.prepare(
        "UPDATE agent_tasks SET status=?1, result_json=?2, updated_at=?3 WHERE id=?4 AND status='running' AND EXISTS (SELECT 1 FROM workflow_runs WHERE id=?5 AND task_id=?4 AND status='running')"
      ).bind(envelope.value.taskStatus, envelope.serialized, recordedAt, taskId, workflowId),
      env.RIRI6_DB.prepare(
        "UPDATE workflow_runs SET status=?1, result_json=?2, error_code=?3, finished_at=?4, updated_at=?4 WHERE id=?5 AND task_id=?6 AND status='running' AND EXISTS (SELECT 1 FROM agent_tasks WHERE id=?6 AND status='running')"
      ).bind(
        envelope.value.taskStatus,
        envelope.serialized,
        result.status === "failed" ? "agent_result_failed" : null,
        result.status === "partial" ? null : recordedAt,
        workflowId,
        taskId
      )
    ]);
    if (!Array.isArray(writes) || writes.length !== 2 || writes.some(item => item?.success === false)) {
      return { ok: false, status: 503, error: "result_store_write_failed" };
    }
    const taskChanges = changedRows(writes[0]);
    const workflowChanges = changedRows(writes[1]);
    if (taskChanges !== 1 || workflowChanges !== 1) {
      return { ok: false, status: 409, error: "task_state_conflict", taskChanges, workflowChanges };
    }
    return { ok: true, status: 200, taskId, workflowId, state: envelope.value.taskStatus };
  } catch {
    return { ok: false, status: 503, error: "result_store_unavailable" };
  }
}
