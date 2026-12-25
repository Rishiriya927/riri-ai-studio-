export interface ApprovalExecutionRequest {
  approvalId: string;
  actionKind: string;
  targetId: string;
  requestFingerprint: string;
  now: string;
  executorId: string;
  amountMinor?: number;
  currency?: string;
}

export interface ApprovalExecutionResult {
  consumed: boolean;
  reason: "consumed" | "not_found_or_not_approved" | "action_mismatch" | "target_mismatch" |
    "fingerprint_mismatch" | "expired" | "already_consumed" | "budget_mismatch" | "invalid_request";
}

/**
 * Atomically consumes one approved action immediately before its protected side effect.
 * The UPDATE predicate binds approval ID, action, target, canonical request fingerprint,
 * expiry, and budget. Budgeted approvals cannot be consumed without an explicit amount
 * and matching currency; unbudgeted approvals cannot be used to authorize a spend.
 *
 * The caller MUST invoke this directly before execution and MUST NOT execute when
 * consumed is false. This primitive does not itself perform the protected side effect.
 */
export async function consumeApprovalForExecution(
  db: D1Database,
  request: ApprovalExecutionRequest
): Promise<ApprovalExecutionResult> {
  const {
    approvalId, actionKind, targetId, requestFingerprint, now, executorId,
    amountMinor, currency
  } = request;
  if (
    !approvalId || !actionKind || !targetId || !requestFingerprint || !executorId ||
    !Number.isFinite(Date.parse(now)) ||
    requestFingerprint.length > 256 ||
    (amountMinor !== undefined && (!Number.isSafeInteger(amountMinor) || amountMinor < 0)) ||
    ((amountMinor === undefined) !== (currency === undefined)) ||
    (currency !== undefined && !/^[A-Z]{3}$/.test(currency))
  ) return { consumed: false, reason: "invalid_request" };

  // D1 batch is transactional and sequential: the audit insert only runs when
  // the immediately preceding conditional UPDATE consumed exactly one row.
  // If audit persistence fails, the batch rolls back and the approval stays approved.
  const batch = await db.batch([
    db.prepare(
      `UPDATE approvals
         SET consumed_at = ?1, executed_by = ?2
       WHERE id = ?3
         AND status = 'approved'
         AND action_kind = ?4
         AND target_id = ?5
         AND request_fingerprint = ?6
         AND expires_at > ?7
         AND consumed_at IS NULL
         AND (
           (
             ?8 IS NULL AND ?9 IS NULL
             AND budget_limit_minor IS NULL
             AND budget_currency IS NULL
           )
           OR
           (
             ?8 IS NOT NULL AND ?9 IS NOT NULL
             AND budget_limit_minor IS NOT NULL
             AND budget_currency = ?9
             AND ?8 <= budget_limit_minor
           )
         )`
    ).bind(
      now, executorId, approvalId, actionKind, targetId, requestFingerprint,
      now, amountMinor ?? null, currency ?? null
    ),
    db.prepare(
      `INSERT INTO audit_logs (id, actor_id, action, target_type, target_id, detail_json)
       SELECT ?1, ?2, 'approval.execution_authorized', 'approval', ?3, ?4
       WHERE changes() = 1`
    ).bind(
      crypto.randomUUID(), executorId, approvalId,
      JSON.stringify({ actionKind, targetId, requestFingerprint, amountMinor: amountMinor ?? null, currency: currency ?? null })
    )
  ]);

  if ((batch[0]?.meta?.changes ?? 0) !== 1) {
    // Deliberately do not reveal which predicate failed to an untrusted caller.
    return { consumed: false, reason: "not_found_or_not_approved" };
  }
  if ((batch[1]?.meta?.changes ?? 0) !== 1) {
    throw new Error("approval_execution_audit_not_persisted");
  }

  return { consumed: true, reason: "consumed" };
}

/** Record the outcome after the protected executor returns or throws. */
export async function recordApprovalExecutionOutcome(
  db: D1Database,
  input: { approvalId: string; executorId: string; outcome: "succeeded" | "failed"; detail?: string }
): Promise<void> {
  if (!input.approvalId || !input.executorId || !["succeeded", "failed"].includes(input.outcome)) {
    throw new TypeError("invalid_execution_outcome");
  }
  await db.prepare(
    `INSERT INTO audit_logs (id, actor_id, action, target_type, target_id, detail_json)
     VALUES (?1, ?2, ?3, 'approval', ?4, ?5)`
  ).bind(
    crypto.randomUUID(), input.executorId, "approval.execution_" + input.outcome,
    input.approvalId, JSON.stringify({ detail: input.detail?.slice(0, 1000) ?? null })
  ).run();
}

/**
 * Consume the approval immediately before invoking a protected server-side executor.
 * A caller must treat an unauthorized result as a hard stop. The executor callback
 * must contain the protected side effect; callers must not execute it separately.
 */
export async function executeApprovedAction<T>(
  db: D1Database,
  request: ApprovalExecutionRequest,
  execute: () => Promise<T>
): Promise<
  | { authorized: false; reason: ApprovalExecutionResult["reason"] }
  | { authorized: true; value: T }
> {
  // Validate the callback before consuming the single-use approval. Otherwise a
  // malformed caller could burn an approval without reaching the protected action.
  if (typeof execute !== "function") throw new TypeError("protected_executor_required");

  const authorization = await consumeApprovalForExecution(db, request);
  if (!authorization.consumed) {
    return { authorized: false, reason: authorization.reason };
  }

  let value: T;
  try {
    value = await execute();
  } catch (error) {
    await recordApprovalExecutionOutcome(db, {
      approvalId: request.approvalId,
      executorId: request.executorId,
      outcome: "failed",
      detail: "protected_executor_failed"
    });
    throw error;
  }

  // If success-audit persistence fails, surface the error. The approval remains
  // consumed, preventing a retry from repeating an uncertain external side effect.
  await recordApprovalExecutionOutcome(db, {
    approvalId: request.approvalId,
    executorId: request.executorId,
    outcome: "succeeded"
  });
  return { authorized: true, value };
}
