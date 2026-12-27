import { createApprovalRequest, fingerprintApprovalAction } from "./approval-execution-gate.js";
import { createPatchApplyContract, verifyPatchApplyContract } from "./patch-apply-contract.js";

const ACTION_TYPE = "draft_patch_apply";

function validText(value, max) {
  return typeof value === "string" && value.trim().length > 0 && value.length <= max;
}

export async function createPatchApprovalAction({
  objective, repository, branch, expectedHeadSha, patch, filesChanged
}) {
  if (!validText(objective, 4000)) return { ok: false, error: "patch_approval_objective_invalid" };
  const contract = await createPatchApplyContract({
    repository, branch, expectedHeadSha, patch, filesChanged
  });
  if (!contract.ok) return contract;
  const action = {
    operationId: ACTION_TYPE,
    objective,
    input: { repository, branch, expectedHeadSha, patch, filesChanged: [...filesChanged], contract }
  };
  const targetId = repository + "@" + branch + "#" + expectedHeadSha;
  const requestFingerprint = await fingerprintApprovalAction({
    actionType: ACTION_TYPE, targetId, action
  });
  return {
    ok: true, actionType: ACTION_TYPE, targetId, action,
    requestFingerprint, contract
  };
}

// Persists the exact patch, file set, repository, branch and expected HEAD in the
// existing owner-approval ledger. This function never applies a patch or calls GitHub.
export async function requestPatchApproval(env, {
  actorId, taskId = null, objective, repository, branch, expectedHeadSha,
  patch, filesChanged, expiresAt, now
}) {
  const prepared = await createPatchApprovalAction({
    objective, repository, branch, expectedHeadSha, patch, filesChanged
  });
  if (!prepared.ok) return { ...prepared, status: 400 };
  const result = await createApprovalRequest(env, {
    actorId, taskId, actionType: prepared.actionType,
    title: "Approve exact Developer Agent patch",
    reason: objective,
    targetId: prepared.targetId,
    action: prepared.action,
    expiresAt, now
  });
  if (!result.ok) return result;
  if (result.requestFingerprint !== prepared.requestFingerprint) {
    return { ok: false, status: 409, error: "patch_approval_fingerprint_persist_mismatch" };
  }
  return { ...result, actionType: prepared.actionType, targetId: prepared.targetId,
    patchSha256: prepared.contract.patchSha256, filesChanged: prepared.contract.filesChanged };
}

// Re-checks the stored approval payload against the current repository HEAD before
// any future patch executor is allowed to run. Exact approval consumption remains
// the responsibility of executeApprovedAction immediately before that executor.
export async function verifyApprovedPatchAction({ action, targetId, currentHeadSha, requestFingerprint }) {
  if (!action || typeof action !== "object" || Array.isArray(action) ||
      action.operationId !== ACTION_TYPE || !validText(action.objective, 4000) ||
      !action.input || typeof action.input !== "object" || Array.isArray(action.input)) {
    return { ok: false, error: "patch_approval_action_invalid" };
  }
  const input = action.input;
  const expectedTarget = input.repository + "@" + input.branch + "#" + input.expectedHeadSha;
  if (targetId !== expectedTarget) return { ok: false, error: "patch_approval_target_mismatch" };
  const verified = await verifyPatchApplyContract({
    contract: input.contract,
    repository: input.repository,
    branch: input.branch,
    currentHeadSha,
    patch: input.patch,
    filesChanged: input.filesChanged
  });
  if (!verified.ok) return verified;
  const actualFingerprint = await fingerprintApprovalAction({
    actionType: ACTION_TYPE, targetId, action
  });
  if (typeof requestFingerprint !== "string" || actualFingerprint !== requestFingerprint) {
    return { ok: false, error: "patch_approval_fingerprint_mismatch" };
  }
  return {
    ok: true, actionType: ACTION_TYPE, targetId,
    repository: input.repository, branch: input.branch,
    expectedHeadSha: currentHeadSha,
    patchSha256: input.contract.patchSha256,
    filesChanged: [...input.contract.filesChanged],
    patch: input.patch
  };
}
