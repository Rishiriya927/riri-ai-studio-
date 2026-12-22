import { createTaskLease, TASK_LEASE_POLICY } from "./task-lease.js";

const TASK_ID = /^[0-9a-f-]{36}$/i;

// One conditional UPDATE is the atomic claim point. Concurrent consumers can
// never claim the same queued row because the status predicate is rechecked
// inside the UPDATE statement. Requires migration 0004_task_leases.sql.
export async function claimNextQueuedTask(env, {
  actorId,
  nowMs = Date.now(),
  leaseDurationMs = TASK_LEASE_POLICY.leaseDurationMs
}) {
  if (!env?.RIRI6_DB || typeof env.RIRI6_DB.prepare !== "function") {
    return { ok: false, status: 503, error: "task_queue_unavailable" };
  }
  if (typeof actorId !== "string" || !actorId.trim() || actorId.length > 128) {
    return { ok: false, status: 400, error: "invalid_task_actor" };
  }

  let lease;
  try {
    lease = createTaskLease(nowMs, leaseDurationMs);
  } catch {
    return { ok: false, status: 400, error: "invalid_task_lease" };
  }

  try {
    const claimed = await env.RIRI6_DB.prepare(
      "UPDATE agent_tasks SET status='running', attempt_count=attempt_count+1, claim_token=?1, lease_expires_at=?2, updated_at=?3 WHERE id=(SELECT id FROM agent_tasks WHERE status='queued' AND attempt_count < ?4 ORDER BY created_at, id LIMIT 1) AND status='queued' AND attempt_count < ?4 RETURNING id, project_id, agent_id, objective, status, attempt_count, claim_token, lease_expires_at"
    ).bind(
      lease.claimToken,
      lease.leaseExpiresAt,
      new Date(nowMs).toISOString(),
      TASK_LEASE_POLICY.maxAttempts
    ).first();

    if (!claimed) return { ok: true, task: null };
    if (!TASK_ID.test(claimed.id) || claimed.status !== "running" ||
        claimed.claim_token !== lease.claimToken) {
      return { ok: false, status: 503, error: "invalid_task_claim_result" };
    }

    // If this follow-up fails, the task remains leased and can be recovered
    // after expiry; it is never silently reset or executed twice.
    await env.RIRI6_DB.prepare(
      "UPDATE workflow_runs SET status='running', started_at=COALESCE(started_at, ?1), updated_at=?1 WHERE task_id=?2 AND status='queued'"
    ).bind(new Date(nowMs).toISOString(), claimed.id).run();

    const workflow = await env.RIRI6_DB.prepare(
      "SELECT id, input_json FROM workflow_runs WHERE task_id=?1 ORDER BY created_at DESC LIMIT 1"
    ).bind(claimed.id).first();
    if (!workflow || typeof workflow.id !== "string") {
      return { ok: false, status: 503, error: "task_workflow_missing" };
    }

    let input = {};
    if (typeof workflow.input_json === "string") {
      try {
        const parsed = JSON.parse(workflow.input_json);
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) input = parsed;
      } catch {
        return { ok: false, status: 503, error: "task_input_invalid" };
      }
    }

    await env.RIRI6_DB.prepare(
      "INSERT INTO audit_logs (id, actor_id, action, target_type, target_id, detail_json) VALUES (?1, ?2, 'agent_task_claimed', 'agent_task', ?3, ?4)"
    ).bind(
      crypto.randomUUID(),
      actorId,
      claimed.id,
      JSON.stringify({ workflowId: workflow.id, attempt: claimed.attempt_count, leaseExpiresAt: claimed.lease_expires_at })
    ).run();

    return {
      ok: true,
      task: {
        taskId: claimed.id,
        workflowId: workflow.id,
        agentId: claimed.agent_id,
        objective: claimed.objective,
        status: claimed.status,
        attemptCount: claimed.attempt_count,
        claimToken: claimed.claim_token,
        leaseExpiresAt: claimed.lease_expires_at,
        input
      }
    };
  } catch {
    // Missing migration/columns or D1 faults fail closed.
    return { ok: false, status: 503, error: "task_claim_unavailable" };
  }
}
