import { TASK_LEASE_POLICY } from "./task-lease.js";

function stmt(db, sql, ...values) {
  return db.prepare(sql).bind(...values);
}

function changes(result) {
  return Number(result?.meta?.changes ?? result?.changes ?? 0);
}

function safeLimit(value) {
  if (!Number.isInteger(value)) return 20;
  return Math.min(100, Math.max(1, value));
}

// Internal maintenance primitive. Run only from a trusted scheduled/internal trigger.
// Requires workers/preview/migrations/0004_task_leases.sql; never expose as a public endpoint.
export async function recoverExpiredAgentTasks(env, options = {}) {
  if (!env?.RIRI6_DB) throw new Error("database_binding_unavailable");
  const nowMs = Number.isFinite(options.nowMs) ? options.nowMs : Date.now();
  if (nowMs < 0) throw new TypeError("invalid_recovery_clock");
  const now = new Date(nowMs).toISOString();
  const limit = safeLimit(options.limit);
  const actorId = "system:task-lease-recovery";

  const expired = await env.RIRI6_DB.prepare(
    "SELECT t.id, t.claim_token, t.attempt_count FROM agent_tasks t WHERE t.status='running' AND t.lease_expires_at IS NOT NULL AND t.lease_expires_at<=?1 AND EXISTS (SELECT 1 FROM workflow_runs w WHERE w.task_id=t.id AND w.status='running') ORDER BY t.lease_expires_at ASC LIMIT ?2"
  ).bind(now, limit).all();

  const outcomes = [];
  for (const task of expired?.results ?? []) {
    if (!task?.id || !task.claim_token) continue;
    const terminal = Number(task.attempt_count) >= TASK_LEASE_POLICY.maxAttempts;
    const nextStatus = terminal ? "failed" : "queued";
    const errorCode = terminal ? "lease_attempt_limit_reached" : null;
    const event = terminal ? "agent_task_lease_exhausted" : "agent_task_lease_requeued";

    // Dependent writes require the exact task transition made in this batch.
    // This prevents a stale recovery candidate from rewriting a newer workflow.
    const result = await env.RIRI6_DB.batch([
      stmt(env.RIRI6_DB,
        "UPDATE agent_tasks SET status=?1, claim_token=NULL, lease_expires_at=NULL, result_json=CASE WHEN ?1='failed' THEN ?2 ELSE result_json END, updated_at=?3 WHERE id=?4 AND status='running' AND claim_token=?5 AND lease_expires_at<=?3 AND EXISTS (SELECT 1 FROM workflow_runs WHERE task_id=?4 AND status='running')",
        nextStatus, JSON.stringify({ error: errorCode }), now, task.id, task.claim_token),
      stmt(env.RIRI6_DB,
        "UPDATE workflow_runs SET status=?1, error_code=?2, finished_at=CASE WHEN ?1='failed' THEN ?3 ELSE NULL END, updated_at=?3 WHERE task_id=?4 AND status='running' AND EXISTS (SELECT 1 FROM agent_tasks WHERE id=?4 AND status=?1 AND claim_token IS NULL AND lease_expires_at IS NULL AND updated_at=?3)",
        nextStatus, errorCode, now, task.id),
      stmt(env.RIRI6_DB,
        "INSERT INTO audit_logs (id, actor_id, action, target_type, target_id, detail_json) SELECT ?1, ?2, ?3, 'agent_task', ?4, ?5 WHERE EXISTS (SELECT 1 FROM workflow_runs WHERE task_id=?4 AND status=?6 AND updated_at=?7)",
        crypto.randomUUID(), actorId, event, task.id, JSON.stringify({
          previousAttemptCount: Number(task.attempt_count),
          nextStatus,
          recoveredAt: now
        }), nextStatus, now)
    ]);

    const updated = changes(result?.[0]) === 1 && changes(result?.[1]) === 1;
    outcomes.push({
      taskId: task.id,
      state: updated ? nextStatus : "unchanged",
      action: updated ? (terminal ? "failed" : "requeued") : "claim_lost"
    });
  }

  return {
    ok: true,
    examined: (expired?.results ?? []).length,
    recovered: outcomes.filter(item => item.action === "requeued").length,
    exhausted: outcomes.filter(item => item.action === "failed").length,
    unchanged: outcomes.filter(item => item.action === "claim_lost").length,
    outcomes
  };
}
