import test from "node:test";
import assert from "node:assert/strict";
import { createPatchApplyContract, verifyPatchApplyContract } from "../src/agents/patch-apply-contract.js";

const path = "workers/preview/src/utils/example.js";
const base = {
  repository: "Rishiriya927/riri-ai-studio-",
  branch: "riri-6.0-development",
  expectedHeadSha: "a".repeat(40),
  patch: "diff --git a/workers/preview/src/utils/example.js b/workers/preview/src/utils/example.js\\n",
  filesChanged: [path]
};

test("creates a deterministic contract bound to exact repository, branch, HEAD, patch hash and paths", async () => {
  const first = await createPatchApplyContract(base);
  const second = await createPatchApplyContract(base);
  assert.equal(first.ok, true);
  assert.deepEqual(first, second);
  assert.equal(first.repository, base.repository);
  assert.equal(first.branch, base.branch);
  assert.equal(first.expectedHeadSha, base.expectedHeadSha);
  assert.equal(first.filesChanged[0], path);
  assert.match(first.patchSha256, /^[a-f0-9]{64}$/);
});

test("rejects any repository, branch, malformed HEAD, unsafe path, duplicate path or oversized patch", async () => {
  for (const override of [
    { repository: "other/repo" }, { branch: "main" }, { expectedHeadSha: "not-a-commit" },
    { filesChanged: ["workers/preview/src/../../secret.js"] }, { filesChanged: [path, path] },
    { filesChanged: ["workers/preview/src/auth/permissions.js"] },
    { patch: "x".repeat(12 * 1024 + 1) }
  ]) assert.equal((await createPatchApplyContract({ ...base, ...override })).ok, false);
});

test("verifies only the exact approved patch against the unchanged branch HEAD", async () => {
  const contract = await createPatchApplyContract(base);
  const verified = await verifyPatchApplyContract({ contract, ...base, currentHeadSha: base.expectedHeadSha });
  assert.equal(verified.ok, true);
  for (const override of [
    { repository: "other/repo" }, { branch: "main" }, { currentHeadSha: "b".repeat(40) },
    { patch: base.patch + "tampered" }, { filesChanged: ["workers/preview/src/utils/other.js"] }
  ]) assert.equal((await verifyPatchApplyContract({ contract, ...base, currentHeadSha: base.expectedHeadSha, ...override })).ok, false);
});

test("rejects a forged or incomplete contract", async () => {
  const result = await verifyPatchApplyContract({
    contract: { actionType: "draft_patch_apply", repository: base.repository, branch: base.branch },
    ...base, currentHeadSha: base.expectedHeadSha
  });
  assert.equal(result.ok, false);
});
