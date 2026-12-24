export { createApprovalRequestFingerprint, type ApprovalFingerprintInput, type ApprovalFingerprintJson } from "./request-fingerprint";
export { consumeApprovalForExecution, recordApprovalExecutionOutcome, executeApprovedAction } from "./execution-gate";

export interface ApprovalPolicyInput {
  actionKind: string;
  amountMinor?: number;
  currency?: string;
  budgetLimitMinor?: number;
  externalSideEffect: boolean;
}

export interface ApprovalPolicyDecision {
  requiresApproval: boolean;
  reasons: string[];
}

/** Central policy: external side effects and budget overruns are never auto-approved. */
export function evaluateApprovalPolicy(input: ApprovalPolicyInput): ApprovalPolicyDecision {
  const reasons: string[] = [];
  const protectedActions = new Set([
    "spend", "publish", "outreach", "finance", "permission_change", "production_deploy"
  ]);
  const explicitlySafeInternalActions = new Set(["internal", "general"]);
  if (protectedActions.has(input.actionKind)) {
    reasons.push(`Protected action requires owner approval: ${input.actionKind}`);
  } else if (!explicitlySafeInternalActions.has(input.actionKind)) {
    // Unknown action kinds must never silently inherit the internal-work policy.
    reasons.push(`Unknown action kind fails closed and requires owner approval: ${input.actionKind}`);
  }
  if (input.externalSideEffect) reasons.push("External side effect requires explicit owner approval");
  if (input.amountMinor !== undefined) {
    if (!Number.isSafeInteger(input.amountMinor) || input.amountMinor < 0) {
      throw new Error("Amount must be a non-negative safe integer in minor currency units");
    }
    if (input.budgetLimitMinor !== undefined &&
        (!Number.isSafeInteger(input.budgetLimitMinor) || input.budgetLimitMinor < 0)) {
      throw new Error("Budget limit must be a non-negative safe integer in minor currency units");
    }
    if (input.budgetLimitMinor !== undefined && input.amountMinor > input.budgetLimitMinor) {
      reasons.push("Estimated amount exceeds the approved task budget");
    }
  }
  return { requiresApproval: reasons.length > 0, reasons };
}

export interface ApprovalDecisionRecord {
  approvalId: string;
  decision: "approved" | "rejected";
  decidedBy: string;
  decidedAt: string;
  reason?: string;
}

/** Validate a recorded owner decision; this does not execute the protected action. */
export function validateApprovalDecision(record: ApprovalDecisionRecord): void {
  if (!record.approvalId.trim() || !record.decidedBy.trim()) {
    throw new Error("Approval id and decision actor are required");
  }
  if (record.decision !== "approved" && record.decision !== "rejected") {
    throw new Error("Unsupported approval decision");
  }
  if (!Number.isFinite(Date.parse(record.decidedAt))) {
    throw new Error("A valid decision timestamp is required");
  }
  if (record.reason !== undefined && record.reason.length > 2000) {
    throw new Error("Decision reason cannot exceed 2000 characters");
  }
}
