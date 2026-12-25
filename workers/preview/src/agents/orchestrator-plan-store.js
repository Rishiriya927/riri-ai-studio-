// Durable owner/project-scoped orchestration plan metadata.
// This repository persists plan topology only; queue execution remains separately gated.
export async function persistOrchestratorPlan(env, {
  ownerId, projectId, idempotencyKey, plan, createdAt = new Date().toISOString()
}) {
  if (!env?.RIRI6_DB || typeof env.RIRI6_DB.batch !== "function" ||
      typeof env.RIRI6_DB.prepare !== "function") {
    return { ok: false, status: 503, error: "orchestrator_plan_store_unavailable" };
  }
  if (typeof ownerId !== "string" || !ownerId.trim() || ownerId.length > 128 ||
      typeof projectId !== "string" || !projectId.trim() || projectId.length > 128 ||
      typeof idempotencyKey !== "string" || !idempotencyKey.trim() || idempotencyKey.length > 128 ||
      !plan || typeof plan.summary !== "string" || !Array.isArray(plan.tasks) ||
      plan.tasks.length < 1 || plan.tasks.length > 12) {
    return { ok: false, status: 400, error: "invalid_orchestrator_plan_record" };
  }

  const planId = crypto.randomUUID();
  try {
    const statements = [
      env.RIRI6_DB.prepare(
        "INSERT INTO orchestrator_plans (id, project_id, owner_id, idempotency_key, plan_json, status, created_at, updated_at) VALUES (?1, ?2, ?3, ?4, ?5, 'queued', ?6, ?6)"
      ).bind(planId, projectId, ownerId, idempotencyKey, JSON.stringify(plan), createdAt),
      ...plan.tasks.map(task => env.RIRI6_DB.prepare(
        "INSERT INTO orchestrator_plan_tasks (plan_id, plan_task_id, agent_id, operation_id, depends_on_json, state, created_at, updated_at) VALUES (?1, ?2, ?3, ?4, ?5, 'pending', ?6, ?6)"
      ).bind(planId, task.taskId, task.agentId, task.operationId, JSON.stringify(task.dependsOn ?? []), createdAt))
    ];
    const writes = await env.RIRI6_DB.batch(statements);
    if (!Array.isArray(writes) || writes.length !== statements.length ||
        writes.some(item => item?.success === false ||
          (item?.meta?.changes !== undefined && item.meta.changes !== 1))) {
      return { ok: false, status: 503, error: "orchestrator_plan_store_write_failed" };
    }
    return { ok: true, status: 201, planId, state: "queued", taskCount: plan.tasks.length };
  } catch {
    try {
      const existing = await env.RIRI6_DB.prepare(
        "SELECT id, plan_json, project_id FROM orchestrator_plans WHERE owner_id=?1 AND idempotency_key=?2 LIMIT 1"
      ).bind(ownerId, idempotencyKey).first();
      if (existing && existing.project_id === projectId && existing.plan_json === JSON.stringify(plan)) {
        return { ok: true, status: 200, planId: existing.id, state: "deduplicated", deduplicated: true };
      }
    } catch { /* fail closed below */ }
    return { ok: false, status: 409, error: "orchestrator_plan_conflict" };
  }
}

export async function linkOrchestratorPlanTask(env, {
  planId, planTaskId, agentTaskId, workflowRunId, linkedAt = new Date().toISOString()
}) {
  if (!env?.RIRI6_DB || typeof env.RIRI6_DB.prepare !== "function" ||
      typeof planId !== "string" || !planId.trim() ||
      typeof planTaskId !== "string" || !planTaskId.trim() ||
      typeof agentTaskId !== "string" || !agentTaskId.trim() ||
      typeof workflowRunId !== "string" || !workflowRunId.trim()) {
    return { ok: false, status: 400, error: "invalid_orchestrator_task_link" };
  }
  try {
    const result = await env.RIRI6_DB.prepare(
      "UPDATE orchestrator_plan_tasks SET agent_task_id=?1, workflow_run_id=?2, state='queued', updated_at=?3 WHERE plan_id=?4 AND plan_task_id=?5 AND state='pending' AND agent_task_id IS NULL AND workflow_run_id IS NULL"
    ).bind(agentTaskId, workflowRunId, linkedAt, planId, planTaskId).run();
    if ((result?.meta?.changes ?? 0) !== 1) {
      const existing = await env.RIRI6_DB.prepare(
        "SELECT agent_task_id, workflow_run_id FROM orchestrator_plan_tasks WHERE plan_id=?1 AND plan_task_id=?2 LIMIT 1"
      ).bind(planId, planTaskId).first();
      if (existing?.agent_task_id === agentTaskId && existing?.workflow_run_id === workflowRunId) {
        return { ok: true, status: 200, deduplicated: true };
      }
      return { ok: false, status: 409, error: "orchestrator_task_link_conflict" };
    }
    return { ok: true, status: 200, deduplicated: false };
  } catch {
    return { ok: false, status: 503, error: "orchestrator_task_link_unavailable" };
  }
}
