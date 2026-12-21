import type { ApprovalKind } from "../../shared-types/src/index";

const ALWAYS_REQUIRES_OWNER_APPROVAL: ReadonlySet<ApprovalKind> = new Set([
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
  if (!kind) return { required: false, reason: "No protected action was requested." };
  if (ALWAYS_REQUIRES_OWNER_APPROVAL.has(kind)) {
    return { required: true, reason: `Owner approval is mandatory for: ${kind}.` };
  }
  return { required: false, reason: "Action is not in the protected-action list." };
}
