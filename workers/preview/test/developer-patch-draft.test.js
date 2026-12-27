import test from "node:test";
import assert from "node:assert/strict";
import { createDeveloperPatchDraft } from "../src/agents/developer-patch-draft.js";

const task = {
  context: { projectId: "riri-6" },
  objective: "Add a null guard",
  files: [{ path: "workers/preview/src/example.js", content: "export function run(value) { return value.trim(); }" }]
};
const validPatch = [
  "diff --git a/workers/preview/src/example.js b/workers/preview/src/example.js",
  "index 1111111..2222222 100644",
  "--- a/workers/preview/src/example.js",
  "+++ b/workers/preview/src/example.js",
  "@@ -1 +1 @@",
  "-export function run(value) { return value.trim(); }",
  "+export function run(value) { return value == null ? \"\" : value.trim(); }"
].join("\n");

test("creates a validated draft and never reports repository writes or executed tests", async () => {
  const calls = [];
  const env = { AI: { async run(model, input) {
    calls.push({ model, input });
    return { response: JSON.stringify({ summary: "Add a null guard.", patch: validPatch }) };
  } } };
  const result = await createDeveloperPatchDraft(env, task);
  assert.equal(calls.length, 1);
  assert.equal(result.status, "draft_ready");
  assert.equal(result.execution, "draft_only");
  assert.deepEqual(result.filesChanged, ["workers/preview/src/example.js"]);
  assert.equal(result.testsExecuted, false);
  assert.equal(result.repositoryWritesPerformed, false);
  assert.equal(result.requiresOwnerApproval, true);
});

test("rejects cross-project tasks before model inference", async () => {
  const env = { AI: { async run() { throw new Error("model_must_not_run"); } } };
  await assert.rejects(() => createDeveloperPatchDraft(env, {
    ...task, context: { projectId: "banking-app" }
  }), /developer_project_scope_mismatch/);
});

test("rejects unsafe, duplicate, secret, and oversized source paths before inference", async () => {
  const env = { AI: { async run() { throw new Error("model_must_not_run"); } } };
  for (const path of ["../secret.js", "workers/preview/src/../auth/permissions.js", "workers/preview/src//double.js", ".env", "workers/.dev.vars", ".git/config", "workers/preview/src/auth/permissions.js", "workers/preview/src/agents/task-queue.js", "workers/preview/wrangler.toml", "workers/preview/migrations/0001.sql", "workers/preview/src/package.json"]) {
    await assert.rejects(() => createDeveloperPatchDraft(env, {
      ...task, files: [{ path, content: "x" }]
    }), /developer_file_invalid_or_out_of_scope/);
  }
  await assert.rejects(() => createDeveloperPatchDraft(env, {
    ...task, files: [task.files[0], task.files[0]]
  }), /developer_file_invalid_or_out_of_scope/);
  await assert.rejects(() => createDeveloperPatchDraft(env, {
    ...task, files: [{ path: "src/large.js", content: "x".repeat(24 * 1024 + 1) }]
  }), /developer_file_invalid_or_out_of_scope/);
});

test("rejects model output with malformed JSON or missing patch", async () => {
  for (const response of ["not-json", JSON.stringify({ summary: "No patch" })]) {
    const env = { AI: { async run() { return { response }; } } };
    await assert.rejects(() => createDeveloperPatchDraft(env, task),
      /developer_model_(?:invalid_json|invalid_shape)/);
  }
});

test("rejects patch paths outside the requested file set", async () => {
  const env = { AI: { async run() {
    return { response: JSON.stringify({ summary: "Bad path", patch: validPatch.replaceAll("workers/preview/src/example.js", "src/other.js") }) };
  } } };
  await assert.rejects(() => createDeveloperPatchDraft(env, task), /developer_patch_path_out_of_scope/);
});

test("rejects new, deleted, binary, mode-change, and incomplete patch forms", async () => {
  const badPatches = [
    validPatch.replace("--- a/workers/preview/src/example.js", "--- /dev/null"),
    validPatch.replace("index 1111111..2222222 100644", "GIT binary patch"),
    validPatch.replace("index 1111111..2222222 100644", "new file mode 100644"),
    validPatch.replace("@@ -1 +1 @@", "not a hunk")
  ];
  for (const patch of badPatches) {
    const env = { AI: { async run() { return { response: JSON.stringify({ summary: "Bad patch", patch }) }; } } };
    await assert.rejects(() => createDeveloperPatchDraft(env, task));
  }
});

test("fails closed when Workers AI is unavailable", async () => {
  await assert.rejects(() => createDeveloperPatchDraft({}, task), /workers_ai_binding_unavailable/);
});
