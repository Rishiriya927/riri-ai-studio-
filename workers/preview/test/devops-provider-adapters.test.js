import test from "node:test";
import assert from "node:assert/strict";
import { createDevOpsProviderAdapters } from "../src/agents/devops-provider-adapters.js";

const ENV = { GITHUB_READ_TOKEN: "gh-read-token-example", CLOUDFLARE_READ_TOKEN: "cf-read-token-example", CLOUDFLARE_ACCOUNT_ID: "a".repeat(32) };

test("does not configure provider calls without read-only credentials", () => {
  const adapters = createDevOpsProviderAdapters({});
  assert.deepEqual(Object.keys(adapters["github-ops"]), []);
  assert.deepEqual(Object.keys(adapters["cloudflare-ops"]), []);
});

test("does not configure Cloudflare adapter with malformed account identifiers", () => {
  const adapters = createDevOpsProviderAdapters({
    CLOUDFLARE_READ_TOKEN: "cf-read-token-example",
    CLOUDFLARE_ACCOUNT_ID: "not-a-valid-account-id"
  });
  assert.deepEqual(Object.keys(adapters["cloudflare-ops"]), []);
});

test("GitHub adapter performs GET-only branch and CI metadata reads", async () => {
  const calls = [];
  const fetchMock = async (url, options) => {
    calls.push({ url: String(url), method: options.method });
    return new Response(JSON.stringify({ commit: { sha: "abcdef1234567890" }, workflow_runs: [{ conclusion: "success" }] }), { status: 200 });
  };
  const adapters = createDevOpsProviderAdapters(ENV, fetchMock);
  const branch = await adapters["github-ops"].read_branch();
  const runs = await adapters["github-ops"].read_workflow_runs();
  assert.equal(branch.status, "completed");
  assert.match(runs.summary, /1 recent workflow runs/);
  assert.equal(calls.every(call => call.method === "GET"), true);
  assert.equal(calls.every(call => call.url.includes("riri-6.0-development")), true);
});

test("Cloudflare adapter reads Worker and D1 metadata only", async () => {
  const calls = [];
  const fetchMock = async (url, options) => {
    calls.push({ url: String(url), method: options.method });
    const result = String(url).includes("/workers/scripts")
      ? [{ id: "riri6-api-preview" }]
      : [{ name: "riri6-staging-business-db" }];
    return new Response(JSON.stringify({ success: true, result }), { status: 200 });
  };
  const adapters = createDevOpsProviderAdapters(ENV, fetchMock);
  const worker = await adapters["cloudflare-ops"].read_worker_metadata();
  const db = await adapters["cloudflare-ops"].read_d1_metadata();
  assert.match(worker.summary, /is present/);
  assert.match(db.summary, /is present/);
  assert.equal(calls.every(call => call.method === "GET"), true);
});

test("provider HTTP errors are not swallowed by the adapter", async () => {
  const adapters = createDevOpsProviderAdapters(ENV, async () => new Response("{}", { status: 403 }));
  await assert.rejects(() => adapters["github-ops"].read_branch(), /provider_http_error/);
});

test("Cloudflare API-level errors fail closed even with HTTP 200", async () => {
  const adapters = createDevOpsProviderAdapters(ENV, async () =>
    new Response(JSON.stringify({ success: false, errors: [{ code: 10000, message: "denied" }] }), { status: 200 })
  );
  await assert.rejects(() => adapters["cloudflare-ops"].read_worker_metadata(), /provider_api_error/);
});

test("invalid JSON payloads are rejected", async () => {
  const adapters = createDevOpsProviderAdapters(ENV, async () =>
    new Response("not-json", { status: 200 })
  );
  await assert.rejects(() => adapters["github-ops"].read_branch());
});

test("GitHub success responses with missing required fields fail closed", async () => {
  const adapters = createDevOpsProviderAdapters(ENV, async () =>
    new Response(JSON.stringify({ workflow_runs: "not-an-array" }), { status: 200 })
  );
  await assert.rejects(() => adapters["github-ops"].read_workflow_runs(), /provider_invalid_response/);
});

test("Cloudflare success responses with malformed result shape fail closed", async () => {
  const adapters = createDevOpsProviderAdapters(ENV, async () =>
    new Response(JSON.stringify({ success: true, result: null }), { status: 200 })
  );
  await assert.rejects(() => adapters["cloudflare-ops"].read_worker_metadata(), /provider_invalid_response/);
});

test("GitHub branch response must contain a commit SHA", async () => {
  const adapters = createDevOpsProviderAdapters(ENV, async () =>
    new Response(JSON.stringify({ commit: {} }), { status: 200 })
  );
  await assert.rejects(() => adapters["github-ops"].read_branch(), /provider_invalid_response/);
});

test("provider arrays containing malformed entries fail closed", async () => {
  const github = createDevOpsProviderAdapters(ENV, async () =>
    new Response(JSON.stringify({ workflow_runs: [null] }), { status: 200 })
  );
  await assert.rejects(() => github["github-ops"].read_workflow_runs(), /provider_invalid_response/);

  const cloudflare = createDevOpsProviderAdapters(ENV, async () =>
    new Response(JSON.stringify({ success: true, result: [null] }), { status: 200 })
  );
  await assert.rejects(() => cloudflare["cloudflare-ops"].read_worker_metadata(), /provider_invalid_response/);
});

test("provider fetch calls receive the runner abort signal", async () => {
  const controller = new AbortController();
  let capturedSignal;
  const adapters = createDevOpsProviderAdapters(ENV, async (_url, options) => {
    capturedSignal = options.signal;
    return new Response(JSON.stringify({ commit: { sha: "abcdef1234567890" } }), { status: 200 });
  });
  await adapters["github-ops"].read_branch({ signal: controller.signal });
  assert.equal(capturedSignal, controller.signal);
});

test("GitHub commit adapter inspects only the current development branch head", async () => {
  const calls = [];
  const sha = "a".repeat(40);
  const adapters = createDevOpsProviderAdapters(ENV, async (url, options) => {
    calls.push({ url: String(url), method: options.method });
    return String(url).includes("/branches/")
      ? new Response(JSON.stringify({ commit: { sha } }), { status: 200 })
      : new Response(JSON.stringify({ commit: { message: "Latest safe commit\nDetails" } }), { status: 200 });
  });
  const result = await adapters["github-ops"].read_commit();
  assert.match(result.summary, new RegExp(sha.slice(0, 12)));
  assert.match(result.summary, /Latest safe commit/);
  assert.doesNotMatch(result.summary, /Details/);
  assert.equal(calls.length, 2);
  assert.equal(calls.every(call => call.method === "GET"), true);
  assert.equal(calls.every(call => call.url.includes("riri-6.0-development") || call.url.includes(sha)), true);
});

test("workflow summary distinguishes failed and active runs", async () => {
  const adapters = createDevOpsProviderAdapters(ENV, async () =>
    new Response(JSON.stringify({ workflow_runs: [
      { name: "Build", status: "in_progress", conclusion: null },
      { name: "Tests", status: "completed", conclusion: "failure" },
      { name: "Docs", status: "completed", conclusion: "success" }
    ] }), { status: 200 })
  );
  const result = await adapters["github-ops"].read_workflow_runs();
  assert.match(result.summary, /1 failed, 1 active/);
  assert.match(result.summary, /Build \(in_progress\/pending\)/);
});

test("Cloudflare deployment metadata is read without issuing writes", async () => {
  const calls = [];
  const adapters = createDevOpsProviderAdapters(ENV, async (url, options) => {
    calls.push({ url: String(url), method: options.method });
    return new Response(JSON.stringify({ success: true, result: { deployments: [{ id: "preview-deploy" }] } }), { status: 200 });
  });
  const result = await adapters["cloudflare-ops"].read_deployment_status();
  assert.match(result.summary, /Checked 1 preview Worker deployments/);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].method, "GET");
  assert.match(calls[0].url, /riri6-api-preview\/deployments/);
});
