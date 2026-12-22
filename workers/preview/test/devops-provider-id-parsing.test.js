import test from "node:test";
import assert from "node:assert/strict";
import { createDevOpsProviderAdapters } from "../src/agents/devops-provider-adapters.js";

const ENV = {
  GITHUB_READ_TOKEN: "gh-read-token-example",
  CLOUDFLARE_READ_TOKEN: "cf-read-token-example",
  CLOUDFLARE_ACCOUNT_ID: "a".repeat(32)
};

test("GitHub workflow-job reader extracts a numeric run ID and uses GET only", async () => {
  const calls = [];
  const adapters = createDevOpsProviderAdapters(ENV, async (url, options) => {
    calls.push({ url: String(url), method: options.method });
    return new Response(JSON.stringify({ jobs: [{ id: 42, name: "test-preview-worker" }] }), { status: 200 });
  });
  const result = await adapters["github-ops"].read_workflow_jobs({
    objective: "Inspect workflow run 51124324663 and its job outcomes."
  });
  assert.equal(result.status, "completed");
  assert.match(result.summary, /1 jobs for workflow run 51124324663/);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].method, "GET");
  assert.match(calls[0].url, /actions\/runs\/51124324663\/jobs/);
});

test("GitHub job-log reader extracts a numeric job ID and uses GET only", async () => {
  const calls = [];
  const adapters = createDevOpsProviderAdapters(ENV, async (url, options) => {
    calls.push({ url: String(url), method: options.method });
    return new Response("safe synthetic job log", { status: 200 });
  });
  const result = await adapters["github-ops"].read_job_logs({
    objective: "Inspect workflow job 157877937454 logs."
  });
  assert.equal(result.status, "completed");
  assert.equal(calls.length, 1);
  assert.equal(calls[0].method, "GET");
  assert.match(calls[0].url, /actions\/jobs\/157877937454\/logs/);
});

test("GitHub workflow-job reader rejects missing run IDs without a provider request", async () => {
  let calls = 0;
  const adapters = createDevOpsProviderAdapters(ENV, async () => {
    calls += 1;
    return new Response(JSON.stringify({ jobs: [] }), { status: 200 });
  });
  const result = await adapters["github-ops"].read_workflow_jobs({ objective: "Inspect the latest run." });
  assert.equal(result.status, "failed");
  assert.equal(calls, 0);
});
