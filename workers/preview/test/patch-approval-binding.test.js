import test from "node:test";
import assert from "node:assert/strict";
import {
  createPatchApprovalAction,
  requestPatchApproval,
  verifyApprovedPatchAction
} from "../src/agents/patch-approval-binding.js";

const base = {
  objective: "Prepare a narrowly scoped UI null guard",
  repository: "Rishiriya927/riri-ai-studio-",
  branch: "riri-6.0-development",
  expectedHeadSha: "a".repeat(40),
  patch: [
    "diff --git a/workers/preview/src/utils/example.js b/workers/preview/src/utils/example.js",
    "index 1111111..2222222 100644",
    "--- a/workers/preview/src/utils/example.js",
    "+++ b/workers/preview/src/utils/example.js",
    "@@ -1 +1 @@",
    "-export const value = input.trim();",
    "+export const value = input == null ? \"\" : input.trim();"
  ].join("\n"),
  filesChanged: ["workers/preview/src/utils/example.js"]
};

test("binds approval fingerprint to exact patch, repository, branch, HEAD and file set", async () => {
  const prepared = await createPatchApprovalAction(base);
  assert.equal(prepared.ok, true);
  assert.equal(prepared.actionType, "draft_patch_apply");
  assert.equal(prepared.targetId, base.repository + "@" + base.branch + "#" + base.expectedHeadSha);
  assert.equal(prepared.action.input.patch, base.patch);
  assert.deepEqual(prepared.contract.filesChanged, base.filesChanged);
  assert.match(prepared.requestFingerprint, /^[a-f0-9]{64}$/);
});

test("verifies the exact approved patch only against the unchanged expected HEAD", async () => {
  const prepared = await createPatchApprovalAction(base);
  const verified = await verifyApprovedPatchAction({
    action: prepared.action, targetId: prepared.targetId,
    currentHeadSha: base.expectedHeadSha, requestFingerprint: prepared.requestFingerprint
  });
  assert.equal(verified.ok, true);
  assert.equal(verified.patch, base.patch);
  assert.deepEqual(verified.filesChanged, base.filesChanged);
  const stale = await verifyApprovedPatchAction({
    action: prepared.action, targetId: prepared.targetId,
    currentHeadSha: "b".repeat(40), requestFingerprint: prepared.requestFingerprint
  });
  assert.equal(stale.ok, false);
});

test("rejects patch, target, file-set and approval-fingerprint tampering", async () => {
  const prepared = await createPatchApprovalAction(base);
  const tampered = structuredClone(prepared.action);
  tampered.input.patch += "\n# altered";
  const changedPatch = await verifyApprovedPatchAction({
    action: tampered, targetId: prepared.targetId,
    currentHeadSha: base.expectedHeadSha, requestFingerprint: prepared.requestFingerprint
  });
  assert.equal(changedPatch.ok, false);
  const changedTarget = await verifyApprovedPatchAction({
    action: prepared.action, targetId: "other-target",
    currentHeadSha: base.expectedHeadSha, requestFingerprint: prepared.requestFingerprint
  });
  assert.equal(changedTarget.ok, false);
  const changedFingerprint = await verifyApprovedPatchAction({
    action: prepared.action, targetId: prepared.targetId,
    currentHeadSha: base.expectedHeadSha, requestFingerprint: "0".repeat(64)
  });
  assert.equal(changedFingerprint.ok, false);
});

test("rejects unsupported repository, branch, unsafe paths and malformed action", async () => {
  assert.equal((await createPatchApprovalAction({ ...base, repository: "attacker/repo" })).ok, false);
  assert.equal((await createPatchApprovalAction({ ...base, branch: "main" })).ok, false);
  assert.equal((await createPatchApprovalAction({ ...base, filesChanged: ["workers/preview/src/auth/permissions.js"] })).ok, false);
  assert.equal((await verifyApprovedPatchAction({ action: {}, targetId: "x", currentHeadSha: base.expectedHeadSha, requestFingerprint: "x" })).ok, false);
});

test("persists the exact immutable patch action through the existing owner approval ledger", async () => {
  const statements = [];
  const db = {
    prepare(sql) {
      return {
        sql, values: [],
        bind(...values) { this.values = values; statements.push(this); return this; }
      };
    },
    async batch(batch) {
      assert.equal(batch.length, 2);
      return batch.map(() => ({ success: true, meta: { changes: 1 } }));
    }
  };
  const result = await requestPatchApproval({ RIRI6_DB: db }, {
    ...base, actorId: "verified-owner-1",
    expiresAt: "2026-12-28T00:00:00.000Z",
    now: "2026-12-27T00:00:00.000Z"
  });
  assert.equal(result.ok, true);
  assert.equal(result.approvalStatus, "pending");
  assert.equal(result.actionType, "draft_patch_apply");
  const storedAction = JSON.parse(statements[0].values[7]);
  assert.equal(storedAction.input.patch, base.patch);
  assert.equal(storedAction.input.contract.expectedHeadSha, base.expectedHeadSha);
  assert.equal(statements[0].values[9], result.requestFingerprint);
});
