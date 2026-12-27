// Immutable approval contract for a future Developer Agent patch executor.
// This module deliberately performs no GitHub writes or provider calls.
const REPOSITORY = "Rishiriya927/riri-ai-studio-";
const BRANCH = "riri-6.0-development";
const MAX_PATCH_BYTES = 12 * 1024;
const MAX_FILES = 8;
const SAFE_PATH = /^workers\\/preview\\/src\\/(?!auth\\/|agents\\/|index\\.js$)[A-Za-z0-9._/-]{1,180}\\.(?:js|mjs|ts|tsx|jsx|css|html)$/i;
const SHA = /^[a-f0-9]{40}$/;
const SHA256 = /^[a-f0-9]{64}$/;

function safeFiles(files) {
  return Array.isArray(files) && files.length > 0 && files.length <= MAX_FILES &&
    files.every(path => typeof path === "string" && SAFE_PATH.test(path) &&
      path.split("/").every(part => part && part !== "." && part !== "..")) &&
    new Set(files).size === files.length;
}

async function sha256(value) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
}

export async function createPatchApplyContract({ repository, branch, expectedHeadSha, patch, filesChanged }) {
  if (repository !== REPOSITORY || branch !== BRANCH || !SHA.test(expectedHeadSha ?? "") ||
      typeof patch !== "string" || !patch.trim() ||
      new TextEncoder().encode(patch).byteLength > MAX_PATCH_BYTES || !safeFiles(filesChanged)) {
    return { ok: false, error: "patch_apply_scope_invalid" };
  }
  return {
    ok: true,
    actionType: "draft_patch_apply",
    repository: REPOSITORY,
    branch: BRANCH,
    expectedHeadSha,
    patchSha256: await sha256(patch),
    filesChanged: [...filesChanged].sort(),
    patchBytes: new TextEncoder().encode(patch).byteLength
  };
}

export async function verifyPatchApplyContract({ contract, repository, branch, currentHeadSha, patch, filesChanged }) {
  if (!contract || typeof contract !== "object" ||
      contract.actionType !== "draft_patch_apply" ||
      contract.repository !== REPOSITORY || contract.branch !== BRANCH ||
      repository !== contract.repository || branch !== contract.branch ||
      !SHA.test(currentHeadSha ?? "") || currentHeadSha !== contract.expectedHeadSha ||
      typeof patch !== "string" || !SHA256.test(contract.patchSha256 ?? "") ||
      await sha256(patch) !== contract.patchSha256 || !safeFiles(filesChanged) ||
      JSON.stringify([...filesChanged].sort()) !== JSON.stringify(contract.filesChanged)) {
    return { ok: false, error: "patch_apply_contract_mismatch" };
  }
  return { ok: true, repository: REPOSITORY, branch: BRANCH, expectedHeadSha: currentHeadSha };
}
