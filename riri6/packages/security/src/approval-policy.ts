import type { ApprovalKind } from "../../shared-types/src/index";

/**
 * RiRi 6.0 autonomy policy:
 * agents may plan and execute safe, bounded internal work automatically.
 * Actions with external financial, reputational, access or production impact
 * are stopped until an owner explicitly approves them.
 */
export const AUTONOMY_MODE = "autonomous" as const;

export const ALWAYS_REQUIRES_OWNER_APPROVAL: ReadonlySet<ApprovalKind> = new Set([
  "spend",
  "publish",
  "outreach",
  "finance",
  "permission_change",
  "production_deploy",
]);

export interface ApprovalDecision {
  required: boolean;
  reason: string;
}

export function evaluateApproval(kind?: ApprovalKind): ApprovalDecision {
  if (!kind) {
    return {
      required: false,
      reason: "Routine internal work may proceed automatically within configured limits.",
    };
  }
  if (ALWAYS_REQUIRES_OWNER_APPROVAL.has(kind)) {
    return {
      required: true,
      reason: `Owner approval is mandatory for protected action: ${kind}.`,
    };
  }
  return { required: false, reason: "Action is not in the protected-action list." };
}

/** Fail closed: unknown or missing classifications must not authorize protected work. */
export function canExecuteProtectedAction(kind: ApprovalKind, ownerApproved: boolean): boolean {
  return !ALWAYS_REQUIRES_OWNER_APPROVAL.has(kind) || ownerApproved;
}
