import test from "node:test";
import assert from "node:assert/strict";
import worker from "../src/index.js";

function request(url, init) { return new Request(url, init); }

test("provider fails closed when GitHub token is not configured", async () => {
  const response = await worker.fetch(request("https://provider.internal/head?repository=Rishiriya927%2Friri-ai-studio-&branch=riri-6.0-development"), {});
  assert.equal(response.status, 503);
  assert.equal((await response.json()).error, "provider_not_configured");
});

test("head endpoint rejects repositories and branches outside the fixed allowlist", async () => {
  const response = await worker.fetch(request("https://provider.internal/head?repository=octocat%2Fother&branch=main"), { GITHUB_TOKEN: "test" });
  assert.equal(response.status, 403);
  assert.equal((await response.json()).error, "scope_not_allowed");
});

test("apply endpoint rejects malformed JSON payload before any GitHub request", async () => {
  const response = await worker.fetch(request("https://provider.internal/apply", {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ repository: "octocat/other" })
  }), { GITHUB_TOKEN: "test" });
  assert.equal(response.status, 400);
  assert.equal((await response.json()).error, "patch_request_invalid");
});

test("unknown routes are not exposed", async () => {
  const response = await worker.fetch(request("https://provider.internal/admin", { method: "GET" }), { GITHUB_TOKEN: "test" });
  assert.equal(response.status, 404);
});

import { parsePatch, applyHunks } from "../src/index.js";

test("unified diff parser applies an exact context-checked modification", () => {
  const patch = [
    "diff --git a/workers/preview/src/utils/example.js b/workers/preview/src/utils/example.js",
    "index 1111111..2222222 100644",
    "--- a/workers/preview/src/utils/example.js",
    "+++ b/workers/preview/src/utils/example.js",
    "@@ -1,2 +1,2 @@",
    " const before = 1;",
    "-const value = 2;",
    "+const value = 3;"
  ].join("\n");
  const files = parsePatch(patch, ["workers/preview/src/utils/example.js"]);
  assert.equal(applyHunks("const before = 1;\nconst value = 2;\n", files[0].hunks),
    "const before = 1;\nconst value = 3;\n");
});

test("unified diff parser rejects paths outside the preview source allowlist", () => {
  const patch = [
    "diff --git a/workers/preview/src/auth/owner-auth.js b/workers/preview/src/auth/owner-auth.js",
    "index 1111111..2222222 100644",
    "--- a/workers/preview/src/auth/owner-auth.js",
    "+++ b/workers/preview/src/auth/owner-auth.js",
    "@@ -1 +1 @@",
    "-const value = 1;",
    "+const value = 2;"
  ].join("\n");
  assert.throws(() => parsePatch(patch, ["workers/preview/src/auth/owner-auth.js"]), /patch_scope_invalid/);
});

test("patch application rejects context mismatch", () => {
  const patch = [
    "diff --git a/workers/preview/src/utils/example.js b/workers/preview/src/utils/example.js",
    "index 1111111..2222222 100644",
    "--- a/workers/preview/src/utils/example.js",
    "+++ b/workers/preview/src/utils/example.js",
    "@@ -1 +1 @@",
    "-const value = 1;",
    "+const value = 2;"
  ].join("\n");
  const files = parsePatch(patch, ["workers/preview/src/utils/example.js"]);
  assert.throws(() => applyHunks("const value = 9;\n", files[0].hunks), /patch_context_mismatch/);
});
