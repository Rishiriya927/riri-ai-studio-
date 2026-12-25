import { createTaskLease, TASK_LEASE_POLICY } from "./task-lease.js";
import { trustedOperationPolicyForAgent, trustedQueueOperationPoliciesForAgent } from "./operation-policy.js";

const TASK_ID = /^[0-9a-f-]{36}$/i;

export async function claimNextQueuedTask(env, {
  actorId,
  projectId,
  nowMs = Date.now(),
  leaseDurationMs = TASK_LEASE_POLICY.leaseDurationMs,
  allowedAgentIds
}) {
  if (!env?.RIRI6_DB || typeof env.RIRI6_DB.prepare !== "function") return { ok: false, status: 503, error: "task_queue_unavailable" };
  if (typeof actorId !== "string" || !actorId.trim() || actorId.length > 128) return { ok: false, status: 400, error: "invalid_task_actor" };
  if (typeof projectId !== "string" || !projectId.trim() || projectId.length > 128) return { ok: false, status: 400, error: "invalid_task_project" };

  if (allowedAgentIds !== undefined && (!Array.isArray(allowedAgentIds) || allowedAgentIds.length < 1 || allowedAgentIds.length > 4 || allowedAgentIds.some(id => !["orchestrator", "developer", "github-ops", "cloudflare-ops"].includes(id)))) return { ok: false, status: 400, error: "invalid_agent_allowlist" };

  let lease;
  try { lease = createTaskLease(nowMs, leaseDurationMs); }
  catch { return { ok: false, status: 400, error: "invalid_task_lease" }; }

  try {
    const actorFilter = " AND EXISTS (SELECT 1 FROM audit_logs a WHERE a.target_type='agent_task' AND a.target_id=agent_tasks.id AND a.actor_id=?6 AND a.action='agent_task_queued')";
    const agentFilter = allowedAgentIds ? " AND agent_id IN (" + allowedAgentIds.map((_, index) => "?"+(index+7)).join(",") + ")" : "";
    const policyAgentIds = allowedAgentIds ?? ["orchestrator", "developer", "github-ops", "cloudflare-ops"];
    const policyClauses = policyAgentIds.flatMap(agentId =>
      trustedQueueOperationPoliciesForAgent(agentId).map(policy =>
        "(agent_tasks.agent_id='" + policy.agentId + "' AND json_extract(w.input_json, '$.__ririTaskPolicy.operationId')='" + policy.operationId + "' AND json_extract(w.input_json, '$.__ririTaskPolicy.actionType')='" + policy.actionType + "')"
      )
    );
    const operationFilter = policyClauses.length ? " AND (" + policyClauses.join(" OR ") + ")" : " AND 0=1";
    const approvalFilter = " AND EXISTS (SELECT 1 FROM workflow_runs w WHERE w.task_id=agent_tasks.id AND json_valid(w.input_json) AND json_extract(w.input_json, '$.__ririTaskPolicy.requiresApproval')=0" + operationFilter + ")";
    const claimSql = "UPDATE agent_tasks SET status='running', attempt_count=attempt_count+1, claim_token=?1, lease_expires_at=?2, updated_at=?3 WHERE id=(SELECT id FROM agent_tasks WHERE status='queued' AND project_id=?4 AND attempt_count < ?5" + actorFilter + approvalFilter + agentFilter + " ORDER BY created_at, id LIMIT 1) AND status='queued' AND project_id=?4 AND attempt_count < ?5" + actorFilter + approvalFilter + agentFilter + " RETURNING id, project_id, agent_id, objective, status, attempt_count, claim_token, lease_expires_at";
    const claimed = await env.RIRI6_DB.prepare(claimSql).bind(lease.claimToken, lease.leaseExpiresAt, new Date(nowMs).toISOString(), projectId, TASK_LEASE_POLICY.maxAttempts, actorId, ...(allowedAgentIds ?? [])).first();

    if (!claimed) return { ok: true, task: null };
    if (!TASK_ID.test(claimed.id) || claimed.project_id !== projectId || claimed.status !== "running" || claimed.claim_token !== lease.claimToken) {
      return { ok: false, status: 503, error: "invalid_task_claim_result" };
    }

    await env.RIRI6_DB.prepare(
      "UPDATE workflow_runs SET status='running', started_at=COALESCE(started_at, ?1), updated_at=?1 WHERE task_id=?2 AND status='queued'"
    ).bind(new Date(nowMs).toISOString(), claimed.id).run();

    const workflow = await env.RIRI6_DB.prepare(
      "SELECT id, input_json FROM workflow_runs WHERE task_id=?1 ORDER BY created_at DESC LIMIT 1"
    ).bind(claimed.id).first();
    if (!workflow || typeof workflow.id !== "string") return { ok: false, status: 503, error: "task_workflow_missing" };
    if (typeof workflow.input_json !== "string") return { ok: false, status: 503, error: "task_input_invalid" };
    let envelope;
    try { envelope = JSON.parse(workflow.input_json); } catch { return { ok: false, status: 503, error: "task_input_invalid" }; }
    if (!envelope || typeof envelope !== "object" || Array.isArray(envelope) || !envelope.__ririTaskPolicy ||
        !envelope.input || typeof envelope.input !== "object" || Array.isArray(envelope.input)) return { ok: false, status: 503, error: "task_policy_missing" };
    const policy = trustedOperationPolicyForAgent(claimed.agent_id, envelope.__ririTaskPolicy.operationId);
    if (!policy || policy.actionType !== envelope.__ririTaskPolicy.actionType ||
        policy.requiresApproval !== envelope.__ririTaskPolicy.requiresApproval) return { ok: false, status: 503, error: "task_policy_mismatch" };

    await env.RIRI6_DB.prepare(
      "INSERT INTO audit_logs (id, actor_id, action, target_type, target_id, detail_json) VALUES (?1, ?2, 'agent_task_claimed', 'agent_task', ?3, ?4)"
    ).bind(crypto.randomUUID(), actorId, claimed.id,
      JSON.stringify({ workflowId: workflow.id, projectId, operationId: policy.operationId, actionType: policy.actionType,
        requiresApproval: policy.requiresApproval, attempt: claimed.attempt_count, leaseExpiresAt: claimed.lease_expires_at })).run();

    return { ok: true, task: { taskId: claimed.id, workflowId: workflow.id, projectId: claimed.project_id,
      agentId: claimed.agent_id, operationId: policy.operationId, actionType: policy.actionType,
      requiresApproval: policy.requiresApproval, objective: claimed.objective, status: claimed.status,
      attemptCount: claimed.attempt_count, claimToken: claimed.claim_token, leaseExpiresAt: claimed.lease_expires_at,
      input: envelope.input } };
  } catch {
    return { ok: false, status: 503, error: "task_claim_unavailable" };
  }
}
