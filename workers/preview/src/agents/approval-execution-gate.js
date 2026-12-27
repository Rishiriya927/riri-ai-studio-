const MAX_TEXT = 512;
const MAX_DETAILS_BYTES = 16 * 1024;

function validText(value, max = MAX_TEXT) {
  return typeof value === "string" && value.trim().length > 0 && value.length <= max;
}

function stableValue(value) {
  if (Array.isArray(value)) return value.map(stableValue);
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.keys(value).sort().map(key => [key, stableValue(value[key])]));
  }
  return value;
}

export async function fingerprintApprovalAction({ actionType, targetId, action }) {
  if (!validText(actionType, 128) || !validText(targetId, 256) ||
      !action || typeof action !== "object" || Array.isArray(action)) {
    throw new TypeError("invalid_approval_action");
  }
  const serialized = JSON.stringify(stableValue({ actionType, targetId, action }));
  if (new TextEncoder().encode(serialized).byteLength > MAX_DETAILS_BYTES) {
    throw new RangeError("approval_action_too_large");
  }
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(serialized));
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
}

function validBudget(budgetLimitMinor, budgetCurrency) {
  if (budgetLimitMinor === null || budgetLimitMinor === undefined) {
    return budgetCurrency === null || budgetCurrency === undefined;
  }
  return Number.isSafeInteger(budgetLimitMinor) && budgetLimitMinor >= 0 &&
    typeof budgetCurrency === "string" && /^[A-Z]{3}$/.test(budgetCurrency);
}

export async function createApprovalRequest(env, {
  actorId, taskId = null, actionType, title, reason, targetId, action,
  budgetLimitMinor = null, budgetCurrency = null, expiresAt, now = new Date().toISOString()
}) {
  if (!env?.RIRI6_DB || typeof env.RIRI6_DB.batch !== "function" ||
      !validText(actorId, 128) || !validText(actionType, 128) ||
      !validText(title, 256) || !validText(reason, 2000) ||
      !validText(targetId, 256) || (taskId !== null && !validText(taskId, 128)) ||
      !validBudget(budgetLimitMinor, budgetCurrency) ||
      !Number.isFinite(Date.parse(now)) || !Number.isFinite(Date.parse(expiresAt)) ||
      Date.parse(expiresAt) <= Date.parse(now)) {
    return { ok: false, status: 400, error: "invalid_approval_request" };
  }
  let fingerprint;
  let details;
  try {
    fingerprint = await fingerprintApprovalAction({ actionType, targetId, action });
    details = JSON.stringify(stableValue(action));
  } catch {
    return { ok: false, status: 400, error: "invalid_approval_action" };
  }
  const approvalId = crypto.randomUUID();
  const eventId = crypto.randomUUID();
  try {
    const writes = await env.RIRI6_DB.batch([
      env.RIRI6_DB.prepare(
        "INSERT INTO approvals (id, task_id, action_kind, reason, status, requested_at, action_type, title, details, target_id, request_fingerprint, expires_at, budget_limit_minor, budget_currency) VALUES (?1, ?2, ?3, ?4, 'pending', ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13)"
      ).bind(approvalId, taskId, actionType, reason, now, actionType, title, details, targetId, fingerprint, expiresAt, budgetLimitMinor, budgetCurrency),
      env.RIRI6_DB.prepare(
        "INSERT INTO approval_events (id, approval_id, event_type, actor_id, detail_json, created_at) VALUES (?1, ?2, 'requested', ?3, ?4, ?5)"
      ).bind(eventId, approvalId, actorId, JSON.stringify({ actionType, targetId, requestFingerprint: fingerprint }), now)
    ]);
    if (!Array.isArray(writes) || writes.length !== 2 ||
        writes.some(item => item?.success === false) ||
        writes.some(item => item?.meta?.changes !== undefined && item.meta.changes !== 1)) {
      return { ok: false, status: 503, error: "approval_request_persist_failed" };
    }
    return { ok: true, status: 201, approvalId, requestFingerprint: fingerprint, approvalStatus: "pending", expiresAt };
  } catch {
    return { ok: false, status: 503, error: "approval_request_store_unavailable" };
  }
}

export async function decideApproval(env, {
  approvalId, actorId, decision, now = new Date().toISOString()
}) {
  if (!env?.RIRI6_DB || typeof env.RIRI6_DB.batch !== "function" ||
      !validText(approvalId, 128) || !validText(actorId, 128) ||
      !["approved", "rejected"].includes(decision) || !Number.isFinite(Date.parse(now))) {
    return { ok: false, status: 400, error: "invalid_approval_decision" };
  }
  const eventId = crypto.randomUUID();
  const auditId = crypto.randomUUID();
  const taskStatus = decision === "approved" ? "queued" : "cancelled";
  const workflowStatus = decision === "approved" ? "queued" : "cancelled";
  try {
    const update = env.RIRI6_DB.prepare(
      "UPDATE approvals SET status=?1, decided_at=?2, decided_by=?3 WHERE id=?4 AND status='pending' AND consumed_at IS NULL AND expires_at>?2 AND (task_id IS NULL OR EXISTS (SELECT 1 FROM agent_tasks t JOIN workflow_runs w ON w.task_id=t.id WHERE t.id=approvals.task_id AND t.status='awaiting_approval' AND w.status='waiting_approval'))"
    ).bind(decision, now, actorId, approvalId);
    const event = env.RIRI6_DB.prepare(
      "INSERT INTO approval_events (id, approval_id, event_type, actor_id, detail_json, created_at) SELECT ?1, ?2, ?3, ?4, ?5, ?6 WHERE EXISTS (SELECT 1 FROM approvals WHERE id=?2 AND status=?3 AND decided_by=?4 AND decided_at=?6)"
    ).bind(eventId, approvalId, decision, actorId, JSON.stringify({ decision }), now);
    const task = env.RIRI6_DB.prepare(
      "UPDATE agent_tasks SET status=?1, updated_at=?2 WHERE id=(SELECT task_id FROM approvals WHERE id=?3 AND status=?4 AND decided_by=?5 AND decided_at=?2) AND status='awaiting_approval'"
    ).bind(taskStatus, now, approvalId, decision, actorId);
    const workflow = env.RIRI6_DB.prepare(
      "UPDATE workflow_runs SET status=?1, updated_at=?2 WHERE task_id=(SELECT task_id FROM approvals WHERE id=?3 AND status=?4 AND decided_by=?5 AND decided_at=?2) AND status='waiting_approval'"
    ).bind(workflowStatus, now, approvalId, decision, actorId);
    const audit = env.RIRI6_DB.prepare(
      "INSERT INTO audit_logs (id, actor_id, action, target_type, target_id, detail_json, created_at) SELECT ?1, ?2, ?3, 'approval', ?4, ?5, ?6 WHERE EXISTS (SELECT 1 FROM approvals WHERE id=?4 AND status=?7 AND decided_by=?2 AND decided_at=?6)"
    ).bind(auditId, actorId, "approval_decision_" + decision, approvalId,
      JSON.stringify({ decision, taskStatus, workflowStatus }), now, decision);
    const writes = await env.RIRI6_DB.batch([update, event, task, workflow, audit]);
    if ((writes?.[0]?.meta?.changes ?? 0) !== 1 ||
        (writes?.[1]?.meta?.changes ?? 0) !== 1 ||
        (writes?.[2]?.meta?.changes ?? 0) !== (writes?.[3]?.meta?.changes ?? 0) ||
        (writes?.[4]?.meta?.changes ?? 0) !== 1) {
      return { ok: false, status: 409, error: "approval_not_pending_expired_or_task_state_conflict" };
    }
    return { ok: true, status: 200, approvalId, decision, taskStatus };
  } catch {
    return { ok: false, status: 503, error: "approval_decision_unavailable" };
  }
}

// Call immediately before the protected side effect. The conditional UPDATE is
// the single-use gate: exact action, target, fingerprint, expiry and budget must
// all match, and only one concurrent caller can change pending consumption.
export async function consumeApproval(env, {
  approvalId, actorId, actionType, targetId, action, budgetLimitMinor = null,
  budgetCurrency = null, actualCostMinor = 0, now = new Date().toISOString()
}) {
  if (!env?.RIRI6_DB || typeof env.RIRI6_DB.batch !== "function" ||
      !validText(approvalId, 128) || !validText(actorId, 128) ||
      !validText(actionType, 128) || !validText(targetId, 256) ||
      !validBudget(budgetLimitMinor, budgetCurrency) ||
      !Number.isSafeInteger(actualCostMinor) || actualCostMinor < 0 ||
      (budgetLimitMinor === null ? actualCostMinor !== 0 : actualCostMinor > budgetLimitMinor) ||
      !Number.isFinite(Date.parse(now))) {
    return { ok: false, status: 400, error: "invalid_approval_consumption" };
  }
  let fingerprint;
  try { fingerprint = await fingerprintApprovalAction({ actionType, targetId, action }); }
  catch { return { ok: false, status: 400, error: "invalid_approval_action" }; }
  const auditId = crypto.randomUUID();
  try {
    const update = env.RIRI6_DB.prepare(
      "UPDATE approvals SET consumed_at=?1, executed_by=?2 WHERE id=?3 AND status='approved' AND consumed_at IS NULL AND expires_at>?1 AND action_type=?4 AND target_id=?5 AND request_fingerprint=?6 AND budget_limit_minor IS ?7 AND budget_currency IS ?8"
    ).bind(now, actorId, approvalId, actionType, targetId, fingerprint, budgetLimitMinor, budgetCurrency);
    const audit = env.RIRI6_DB.prepare(
      "INSERT INTO audit_logs (id, actor_id, action, target_type, target_id, detail_json, created_at) SELECT ?1, ?2, 'approval_consumed', 'approval', ?3, ?4, ?5 WHERE EXISTS (SELECT 1 FROM approvals WHERE id=?3 AND consumed_at=?5 AND executed_by=?2) AND NOT EXISTS (SELECT 1 FROM audit_logs WHERE action='approval_consumed' AND target_type='approval' AND target_id=?3)"
    ).bind(auditId, actorId, approvalId, JSON.stringify({ actionType, targetId, requestFingerprint: fingerprint, budgetLimitMinor, budgetCurrency, actualCostMinor }), now);
    const writes = await env.RIRI6_DB.batch([update, audit]);
    if ((writes?.[0]?.meta?.changes ?? 0) !== 1 || (writes?.[1]?.meta?.changes ?? 0) !== 1) {
      return { ok: false, status: 409, error: "approval_missing_mismatch_expired_or_consumed" };
    }
    return { ok: true, status: 200, approvalId, consumedAt: now, executedBy: actorId };
  } catch {
    return { ok: false, status: 503, error: "approval_consumption_unavailable" };
  }
}


export async function recordApprovalExecutionOutcome(env, {
  approvalId, actorId, outcome, errorCode = null, now = new Date().toISOString()
}) {
  if (!env?.RIRI6_DB || typeof env.RIRI6_DB.prepare !== "function" ||
      !validText(approvalId, 128) || !validText(actorId, 128) ||
      !["succeeded", "failed"].includes(outcome) ||
      (errorCode !== null && !validText(errorCode, 128)) ||
      !Number.isFinite(Date.parse(now))) {
    return { ok: false, status: 400, error: "invalid_approval_execution_outcome" };
  }
  try {
    const result = await env.RIRI6_DB.prepare(
      "INSERT INTO audit_logs (id, actor_id, action, target_type, target_id, detail_json, created_at) SELECT ?1, ?2, ?3, 'approval', ?4, ?5, ?6 WHERE EXISTS (SELECT 1 FROM approvals WHERE id=?4 AND consumed_at IS NOT NULL AND executed_by=?2) AND NOT EXISTS (SELECT 1 FROM audit_logs WHERE target_type='approval' AND target_id=?4 AND action IN ('approval_execution_succeeded','approval_execution_failed'))"
    ).bind(
      crypto.randomUUID(), actorId,
      outcome === "succeeded" ? "approval_execution_succeeded" : "approval_execution_failed",
      approvalId, JSON.stringify({ outcome, errorCode }), now
    ).run();
    if ((result?.meta?.changes ?? result?.changes ?? 0) !== 1) {
      return { ok: false, status: 409, error: "approval_outcome_not_recorded" };
    }
    return { ok: true, status: 200, approvalId, outcome };
  } catch {
    return { ok: false, status: 503, error: "approval_outcome_store_unavailable" };
  }
}

// The only supported execution wrapper for approval-required actions. It consumes
// the exact approval immediately before dispatch, then records a sanitized outcome.
export async function executeApprovedAction(env, approval, execute) {
  if (typeof execute !== "function") {
    return { ok: false, status: 503, error: "approved_action_executor_unavailable" };
  }
  const consumed = await consumeApproval(env, approval);
  if (!consumed.ok) return consumed;
  let result;
  try {
    result = await execute(Object.freeze({
      approvalId: consumed.approvalId,
      actorId: consumed.executedBy,
      actionType: approval.actionType,
      targetId: approval.targetId,
      action: stableValue(approval.action),
      budgetLimitMinor: approval.budgetLimitMinor ?? null,
      budgetCurrency: approval.budgetCurrency ?? null,
      actualCostMinor: approval.actualCostMinor ?? 0
    }));
  } catch {
    result = { ok: false, error: "approved_action_execution_failed" };
  }
  const outcome = result?.ok === true ? "succeeded" : "failed";
  const audited = await recordApprovalExecutionOutcome(env, {
    approvalId: consumed.approvalId,
    actorId: consumed.executedBy,
    outcome,
    errorCode: result?.ok === true ? null :
      (validText(result?.error, 128) ? result.error : "approved_action_execution_failed"),
    now: typeof approval.now === "string" ? approval.now : new Date().toISOString()
  });
  if (!audited.ok) {
    return { ok: false, status: audited.status, error: audited.error, approvalConsumed: true, executionOutcome: outcome };
  }
  return { ok: outcome === "succeeded", status: outcome === "succeeded" ? 200 : 500,
    approvalId: consumed.approvalId, outcome, result: outcome === "succeeded" ? result : undefined,
    error: outcome === "failed" ? (result?.error || "approved_action_execution_failed") : undefined };
}
