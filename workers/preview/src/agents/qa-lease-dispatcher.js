import { runQaAnalysis } from "./qa-agent.js";
import { createTaskLease, TASK_LEASE_POLICY } from "./task-lease.js";

function parseInput(value) {
  if (typeof value !== "string" || !value) return {};
  try {
    const parsed = JSON.parse(value);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

function changes(result) {
  return Number(result?.meta?.changes ?? result?.changes ?? 0);
}

function stmt(db, sql, ...values) {
  return db.prepare(sql).bind(...values);
}

function safeErrorCode(error) {
  const message = typeof error?.message === "string" ? error.message : "";
  return /^[a-z0-9_]{1,64}$/.test(message) ? message : "qa_execution_failed";
}

// Lease-aware QA executor. Requires migration 0002_agent_task_leases.sql.
// Keep internal: the caller must authenticate the owner and authorize project access.
export async function executeLeasedQaTask(env, taskId, actorId, options = {}) {
  if (!env?.RIRI6_DB || !env?.AI) throw new Error("dispatcher_bindings_unavailable");
  if (typeof actorId !== "string" || !actorId.trim() || actorId.length > 128) {
    return { ok: false, status: 400, error: "invalid_actor" };
  }
  if (typeof taskId !== "string" || !/^[0-9a-f-]{36}$/i.test(taskId)) {
    return { ok: false, status: 400, error: "invalid_task_id" };
  }

  const nowMs = Number.isFinite(options.nowMs) ? options.nowMs : Date.now();
  const lease = createTaskLease(nowMs, options.leaseDurationMs ?? TASK_LEASE_POLICY.leaseDurationMs);
  const now = new Date(nowMs).toISOString();

  // The task and workflow must both still be queued. The conditional update is the
  // single-winner claim; a random token fences off stale workers after lease expiry.
  const claim = await env.RIRI6_DB.batch([
    stmt(env.RIRI6_DB,
      "UPDATE agent_tasks SET status='running', claim_token=?1, lease_expires_at=?2, attempt_count=attempt_count+1, updated_at=?3 WHERE id=?4 AND agent_id='qa' AND status='queued' AND attempt_count < ?5 AND EXISTS (SELECT 1 FROM workflow_runs WHERE task_id=?4 AND status='queued')",
      lease.claimToken, lease.leaseExpiresAt, now, taskId, TASK_LEASE_POLICY.maxAttempts),
    stmt(env.RIRI6_DB,
      "UPDATE workflow_runs SET status='running', started_at=COALESCE(started_at,?1), updated_at=?1 WHERE task_id=?2 AND status='queued' AND EXISTS (SELECT 1 FROM agent_tasks WHERE id=?2 AND status='running' AND claim_token=?3)",
      now, taskId, lease.claimToken)
  ]);

  if (changes(claim?.[0]) !== 1) {
    return { ok: false, status: 409, error: "task_not_queued_or_not_qa" };
  }

  const row = await env.RIRI6_DB.prepare(
    "SELECT t.objective, w.id AS workflow_id, w.input_json FROM agent_tasks t JOIN workflow_runs w ON w.task_id=t.id WHERE t.id=?1 AND t.status='running' AND t.claim_token=?2 AND t.lease_expires_at>?3 AND w.status='running' ORDER BY w.created_at DESC LIMIT 1"
  ).bind(taskId, lease.claimToken, now).first();

  if (!row) {
    return { ok: false, status: 409, error: "task_lease_lost" };
  }

  try {
    const output = await runQaAnalysis(env, {
      objective: row.objective,
      input: parseInput(row.input_json)
    });
    const completedAt = new Date().toISOString();
    const resultJson = JSON.stringify({
      agentId: "qa",
      model: output.model,
      ...output.result,
      completedAt
    });
    const persisted = await env.RIRI6_DB.batch([
      stmt(env.RIRI6_DB,
        "UPDATE agent_tasks SET status='succeeded', result_json=?1, claim_token=NULL, lease_expires_at=NULL, updated_at=?2 WHERE id=?3 AND status='running' AND claim_token=?4 AND lease_expires_at>?2",
        resultJson, completedAt, taskId, lease.claimToken),
      stmt(env.RIRI6_DB,
        "UPDATE workflow_runs SET status='succeeded', result_json=?1, finished_at=?2, updated_at=?2 WHERE id=?3 AND status='running' AND EXISTS (SELECT 1 FROM agent_tasks WHERE id=?4 AND status='succeeded' AND claim_token IS NULL)",
        resultJson, completedAt, row.workflow_id, taskId),
      stmt(env.RIRI6_DB,
        "INSERT INTO audit_logs (id, actor_id, action, target_type, target_id, detail_json) SELECT ?1, ?2, 'qa_task_succeeded', 'agent_task', ?3, ?4 WHERE EXISTS (SELECT 1 FROM agent_tasks WHERE id=?3 AND status='succeeded' AND claim_token IS NULL)",
        crypto.randomUUID(), actorId, taskId, JSON.stringify({ workflowId: row.workflow_id, model: output.model }))
    ]);
    if (changes(persisted?.[0]) !== 1) {
      return { ok: false, status: 409, error: "task_lease_lost_before_completion" };
    }
    return { ok: true, status: 200, taskId, workflowId: row.workflow_id, state: "succeeded", result: output.result };
  } catch (error) {
    const errorCode = safeErrorCode(error);
    const failedAt = new Date().toISOString();
    const persisted = await env.RIRI6_DB.batch([
      stmt(env.RIRI6_DB,
        "UPDATE agent_tasks SET status='failed', result_json=?1, claim_token=NULL, lease_expires_at=NULL, updated_at=?2 WHERE id=?3 AND status='running' AND claim_token=?4 AND lease_expires_at>?2",
        JSON.stringify({ error: errorCode }), failedAt, taskId, lease.claimToken),
      stmt(env.RIRI6_DB,
        "UPDATE workflow_runs SET status='failed', error_code=?1, finished_at=?2, updated_at=?2 WHERE id=?3 AND status='running' AND EXISTS (SELECT 1 FROM agent_tasks WHERE id=?4 AND status='failed' AND claim_token IS NULL)",
        errorCode, failedAt, row.workflow_id, taskId),
      stmt(env.RIRI6_DB,
        "INSERT INTO audit_logs (id, actor_id, action, target_type, target_id, detail_json) SELECT ?1, ?2, 'qa_task_failed', 'agent_task', ?3, ?4 WHERE EXISTS (SELECT 1 FROM agent_tasks WHERE id=?3 AND status='failed' AND claim_token IS NULL)",
        crypto.randomUUID(), actorId, taskId, JSON.stringify({ workflowId: row.workflow_id, errorCode }))
    ]);
    if (changes(persisted?.[0]) !== 1) {
      return { ok: false, status: 409, error: "task_lease_lost_before_failure_record" };
    }
    return { ok: false, status: 502, taskId, workflowId: row.workflow_id, state: "failed", error: errorCode };
  }
}
