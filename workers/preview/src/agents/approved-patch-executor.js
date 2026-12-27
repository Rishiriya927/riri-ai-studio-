import { executeApprovedAction } from "./approval-execution-gate.js";
import { verifyApprovedPatchAction } from "./patch-approval-binding.js";

// The only patch execution bridge. It checks live HEAD and the immutable patch
// contract before consuming the owner approval, then invokes an injected executor.
// Provider writes remain outside this module and must be explicitly supplied.
export async function executeApprovedPatch(env, {
  approvalId, actorId, actionType, targetId, action, requestFingerprint,
  budgetLimitMinor = null, budgetCurrency = null, actualCostMinor = 0,
  now, getCurrentHead, applyPatch
}) {
  if (actionType !== "draft_patch_apply" ||
      typeof getCurrentHead !== "function" || typeof applyPatch !== "function") {
    return { ok: false, status: 400, error: "approved_patch_executor_invalid" };
  }
  let currentHeadSha;
  try {
    currentHeadSha = await getCurrentHead({
      repository: action?.input?.repository,
      branch: action?.input?.branch
    });
  } catch {
    return { ok: false, status: 503, error: "patch_head_lookup_failed" };
  }
  const verified = await verifyApprovedPatchAction({
    action, targetId, currentHeadSha, requestFingerprint
  });
  if (!verified.ok) return { ok: false, status: 409, error: verified.error };

  return executeApprovedAction(env, {
    approvalId, actorId, actionType, targetId, action, requestFingerprint,
    budgetLimitMinor, budgetCurrency, actualCostMinor, now
  }, async consumed => {
    // Re-check the live HEAD immediately before the side effect to close the
    // verification-to-execution race. The approval is already single-use here.
    const latestHead = await getCurrentHead({
      repository: verified.repository, branch: verified.branch
    });
    if (latestHead !== verified.expectedHeadSha) {
      return { ok: false, error: "patch_head_changed_before_execution" };
    }
    return applyPatch(Object.freeze({
      approvalId: consumed.approvalId,
      actorId: consumed.actorId,
      repository: verified.repository,
      branch: verified.branch,
      expectedHeadSha: verified.expectedHeadSha,
      patchSha256: verified.patchSha256,
      filesChanged: verified.filesChanged,
      patch: verified.patch
    }));
  });
}
