// Durable owner/project-scoped orchestration plan metadata.
// This repository persists plan topology only; queue execution remains separately gated.
export async function persistOrchestratorPlan(env, {
  ownerId, projectId, idempotencyKey, plan, inputByTaskId = {}, createdAt = new Date().toISOString()
}) {
  if (!env?.RIRI6_DB || typeof env.RIRI6_DB.batch !== "function" ||
      typeof env.RIRI6_DB.prepare !== "function") {
    return { ok: false, status: 503, error: "orchestrator_plan_store_unavailable" };
  }
  if (typeof ownerId !== "string" || !ownerId.trim() || ownerId.length > 128 ||
      typeof projectId !== "string" || !projectId.trim() || projectId.length > 128 ||
      typeof idempotencyKey !== "string" || !idempotencyKey.trim() || idempotencyKey.length > 128 ||
      !plan || typeof plan.summary !== "string" || !Array.isArray(plan.tasks) ||
      plan.tasks.length < 1 || plan.tasks.length > 12 || !inputByTaskId || typeof inputByTaskId !== "object" || Array.isArray(inputByTaskId)) {
    return { ok: false, status: 400, error: "invalid_orchestrator_plan_record" };
  }

  let serializedInputs;
  try {
    const allowedIds = new Set(plan.tasks.map(task => task.taskId));
    if (Object.keys(inputByTaskId).some(id => !allowedIds.has(id))) return { ok: false, status: 400, error: "invalid_orchestrator_task_inputs" };
    serializedInputs = new Map();
    for (const task of plan.tasks) {
      const serialized = JSON.stringify(inputByTaskId[task.taskId] ?? {});
      if (serialized === undefined || serialized.length > 8192) return { ok: false, status: 400, error: "invalid_orchestrator_task_input_size" };
      serializedInputs.set(task.taskId, serialized);
    }
  } catch { return { ok: false, status: 400, error: "invalid_orchestrator_task_inputs" }; }

  const planId = crypto.randomUUID();
  try {
    const statements = [
      env.RIRI6_DB.prepare(
        "INSERT INTO orchestrator_plans (id, project_id, owner_id, idempotency_key, plan_json, status, created_at, updated_at) VALUES (?1, ?2, ?3, ?4, ?5, 'queued', ?6, ?6)"
      ).bind(planId, projectId, ownerId, idempotencyKey, JSON.stringify(plan), createdAt),
      ...plan.tasks.map(task => env.RIRI6_DB.prepare(
        "INSERT INTO orchestrator_plan_tasks (plan_id, plan_task_id, agent_id, operation_id, depends_on_json, input_json, state, created_at, updated_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, 'pending', ?7, ?7)"
      ).bind(planId, task.taskId, task.agentId, task.operationId, JSON.stringify(task.dependsOn ?? []), serializedInputs.get(task.taskId), createdAt))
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
        const existingTasks = await env.RIRI6_DB.prepare(
          "SELECT plan_task_id, input_json FROM orchestrator_plan_tasks WHERE plan_id=?1 ORDER BY plan_task_id"
        ).bind(existing.id).all();
        const expectedInputs = plan.tasks.map(task => ({
          plan_task_id: task.taskId,
          input_json: serializedInputs.get(task.taskId)
        })).sort((a, b) => a.plan_task_id.localeCompare(b.plan_task_id));
        const actualInputs = (existingTasks?.results ?? []).map(task => ({
          plan_task_id: task.plan_task_id,
          input_json: task.input_json || "{}"
        })).sort((a, b) => a.plan_task_id.localeCompare(b.plan_task_id));
        if (actualInputs.length === expectedInputs.length &&
            actualInputs.every((task, index) =>
              task.plan_task_id === expectedInputs[index].plan_task_id &&
              task.input_json === expectedInputs[index].input_json)) {
          return { ok: true, status: 200, planId: existing.id, state: "deduplicated", deduplicated: true };
        }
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
      "UPDATE orchestrator_plan_tasks SET agent_task_id=?1, workflow_run_id=?2, state='queued', updated_at=?3 WHERE plan_id=?4 AND plan_task_id=?5 AND state IN ('pending','running') AND agent_task_id IS NULL AND workflow_run_id IS NULL"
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


export async function readOrchestratorPlanState(env, { planId, ownerId, projectId }) {
  if (!env?.RIRI6_DB || typeof env.RIRI6_DB.prepare !== "function") {
    return { ok: false, status: 503, error: "orchestrator_plan_store_unavailable" };
  }
  if (typeof planId !== "string" || !planId.trim() ||
      typeof ownerId !== "string" || !ownerId.trim() ||
      typeof projectId !== "string" || !projectId.trim()) {
    return { ok: false, status: 400, error: "invalid_orchestrator_plan_scope" };
  }
  try {
    const plan = await env.RIRI6_DB.prepare(
      "SELECT id, plan_json, status, idempotency_key FROM orchestrator_plans WHERE id=?1 AND owner_id=?2 AND project_id=?3 LIMIT 1"
    ).bind(planId, ownerId, projectId).first();
    if (!plan) return { ok: false, status: 404, error: "orchestrator_plan_not_found" };
    let definition;
    try { definition = JSON.parse(plan.plan_json); } catch {
      return { ok: false, status: 503, error: "orchestrator_plan_corrupt" };
    }
    const rows = await env.RIRI6_DB.prepare(
      "SELECT plan_task_id, agent_id, operation_id, depends_on_json, input_json, agent_task_id, workflow_run_id, state, result_json, updated_at FROM orchestrator_plan_tasks WHERE plan_id=?1 ORDER BY created_at, plan_task_id"
    ).bind(planId).all();
    if (!Array.isArray(rows?.results)) return { ok: false, status: 503, error: "orchestrator_plan_tasks_unavailable" };
    const tasks = rows.results.map(row => {
      let dependsOn = [];
      let result = null;
      let input = {};
      try { dependsOn = JSON.parse(row.depends_on_json || "[]"); } catch { throw new Error("invalid_dependencies"); }
      try { input = JSON.parse(row.input_json || "{}"); } catch { throw new Error("invalid_task_input"); }
      if (row.result_json) {
        try { result = JSON.parse(row.result_json); } catch { throw new Error("invalid_task_result"); }
      }
      return {
        taskId: row.plan_task_id, agentId: row.agent_id, operationId: row.operation_id,
        dependsOn, input, agentTaskId: row.agent_task_id, workflowId: row.workflow_run_id,
        state: row.state, result, updatedAt: row.updated_at
      };
    });
    return { ok: true, status: 200, plan: { ...definition, id: plan.id, state: plan.status, idempotencyKey: plan.idempotency_key }, tasks };
  } catch {
    return { ok: false, status: 503, error: "orchestrator_plan_state_unavailable" };
  }
}
