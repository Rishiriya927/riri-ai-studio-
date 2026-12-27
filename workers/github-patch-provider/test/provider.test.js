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
