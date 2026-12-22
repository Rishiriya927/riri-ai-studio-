import { runQaAnalysis } from "./qa-agent.js";

function parseJson(value, fallback = {}) {
  if (typeof value !== "string" || !value) return fallback;
  try {
    const parsed = JSON.parse(value);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : fallback;
  } catch {
    return fallback;
  }
}

function changed(result) {
  return Number(result?.meta?.changes ?? result?.changes ?? 0) > 0;
}

function statement(db, sql, ...params) {
  return db.prepare(sql).bind(...params);
}

// Internal dispatcher primitive. It is deliberately not wired to an HTTP route.
// Call only from a trusted, authenticated dispatcher after verifying the owner.
export async function executeQueuedQaTask(env, taskId, actorId = "system:qa-dispatcher") {
  if (!env?.RIRI6_DB || !env?.AI) throw new Error("dispatcher_bindings_unavailable");
  if (typeof actorId !== "string" || !actorId.trim() || actorId.length > 128) {
    return { ok: false, status: 400, error: "invalid_actor" };
  }
  if (typeof taskId !== "string" || !/^[0-9a-f-]{36}$/i.test(taskId)) {
    return { ok: false, status: 400, error: "invalid_task_id" };
  }

  // D1 batch is transactional: the queued -> running transition is the single-winner claim.
  const claim = await env.RIRI6_DB.batch([
    statement(env.RIRI6_DB,
      "UPDATE agent_tasks SET status = 'running', updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = ?1 AND agent_id = 'qa' AND status = 'queued'",
      taskId),
    statement(env.RIRI6_DB,
      "UPDATE workflow_runs SET status = 'running', started_at = COALESCE(started_at, strftime('%Y-%m-%dT%H:%M:%fZ','now')), updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE task_id = ?1 AND status = 'queued' AND EXISTS (SELECT 1 FROM agent_tasks WHERE id = ?1 AND status = 'running')",
      taskId)
  ]);

  if (!changed(claim?.[0])) {
    return { ok: false, status: 409, error: "task_not_queued_or_not_qa" };
  }

  const row = await env.RIRI6_DB.prepare(
    "SELECT t.id, t.objective, t.project_id, w.id AS workflow_id, w.input_json FROM agent_tasks t JOIN workflow_runs w ON w.task_id = t.id WHERE t.id = ?1 AND t.status = 'running' AND w.status = 'running' ORDER BY w.created_at DESC LIMIT 1"
  ).bind(taskId).first();

  if (!row) {
    await env.RIRI6_DB.prepare(
      "UPDATE agent_tasks SET status = 'failed', updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = ?1 AND status = 'running'"
    ).bind(taskId).run();
    return { ok: false, status: 500, error: "claimed_task_record_missing" };
  }

  try {
    const output = await runQaAnalysis(env, {
      objective: row.objective,
      input: parseJson(row.input_json)
    });
    const resultJson = JSON.stringify({
      agentId: "qa",
      model: output.model,
      ...output.result,
      completedAt: new Date().toISOString()
    });
    await env.RIRI6_DB.batch([
      statement(env.RIRI6_DB,
        "UPDATE agent_tasks SET status = 'succeeded', result_json = ?1, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = ?2 AND status = 'running'",
        resultJson, taskId),
      statement(env.RIRI6_DB,
        "UPDATE workflow_runs SET status = 'succeeded', result_json = ?1, finished_at = strftime('%Y-%m-%dT%H:%M:%fZ','now'), updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = ?2 AND status = 'running'",
        resultJson, row.workflow_id),
      statement(env.RIRI6_DB,
        "INSERT INTO audit_logs (id, actor_id, action, target_type, target_id, detail_json) VALUES (?1, ?2, 'qa_task_succeeded', 'agent_task', ?3, ?4)",
        crypto.randomUUID(), actorId, taskId, JSON.stringify({ workflowId: row.workflow_id, model: output.model }))
    ]);
    return { ok: true, status: 200, taskId, workflowId: row.workflow_id, state: "succeeded", result: output.result };
  } catch (error) {
    const candidateCode = typeof error?.message === "string" ? error.message : "";
    const errorCode = /^[a-z0-9_]{1,64}$/.test(candidateCode) ? candidateCode : "qa_execution_failed";
    await env.RIRI6_DB.batch([
      statement(env.RIRI6_DB,
        "UPDATE agent_tasks SET status = 'failed', result_json = ?1, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = ?2 AND status = 'running'",
        JSON.stringify({ error: errorCode }), taskId),
      statement(env.RIRI6_DB,
        "UPDATE workflow_runs SET status = 'failed', error_code = ?1, finished_at = strftime('%Y-%m-%dT%H:%M:%fZ','now'), updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = ?2 AND status = 'running'",
        errorCode, row.workflow_id),
      statement(env.RIRI6_DB,
        "INSERT INTO audit_logs (id, actor_id, action, target_type, target_id, detail_json) VALUES (?1, ?2, 'qa_task_failed', 'agent_task', ?3, ?4)",
        crypto.randomUUID(), actorId, taskId, JSON.stringify({ workflowId: row.workflow_id, errorCode }))
    ]);
    return { ok: false, status: 502, taskId, workflowId: row.workflow_id, state: "failed", error: errorCode };
  }
}
