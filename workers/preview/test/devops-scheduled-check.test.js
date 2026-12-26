import test from "node:test";
import assert from "node:assert/strict";
import { runScheduledDevOpsCheck } from "../src/agents/devops-scheduled-check.js";
import { createDevOpsProviderAdapters } from "../src/agents/devops-provider-adapters.js";

test("scheduled read-only checks remain disabled until explicitly enabled by owner", async () => {
  const result = await runScheduledDevOpsCheck({});
  assert.equal(result.state, "disabled");
});

test("chief orchestrator aggregates both provider agents into a bounded report", async () => {
  const logs = [];
  const adapters = {
    "github-ops": {
      read_branch: async () => ({ status: "completed", summary: "Branch checked.", evidence: [{ reference: "github:branch" }] }),
      read_commit: async () => ({ status: "completed", summary: "Latest commit checked.", evidence: [{ reference: "github:commit" }] }),
      read_workflow_runs: async () => ({ status: "completed", summary: "CI checked.", evidence: [{ reference: "github:ci" }] })
    },
    "cloudflare-ops": {
      read_worker_metadata: async () => ({ status: "completed", summary: "Worker checked.", evidence: [{ reference: "cf:worker" }] }),
      read_deployment_status: async () => ({ status: "completed", summary: "Deployment metadata checked.", evidence: [{ reference: "cf:deployments" }] }),
      read_d1_metadata: async () => ({ status: "completed", summary: "D1 checked.", evidence: [{ reference: "cf:d1" }] })
    }
  };
  const result = await runScheduledDevOpsCheck({
    DEVOPS_READONLY_CHECKS_ENABLED: "true",
    GITHUB_READ_TOKEN: "test-github-read-token",
    CLOUDFLARE_READ_TOKEN: "test-cloudflare-read-token",
    CLOUDFLARE_ACCOUNT_ID: "0123456789abcdef0123456789abcdef"
  }, {
    adapters, now: () => new Date("2026-12-22T12:00:00.000Z"), log: value => logs.push(value)
  });
  assert.equal(result.ok, true);
  assert.equal(result.report.status, "completed");
  assert.equal(result.report.agents.github.evidence.length, 3);
  assert.equal(result.report.agents.cloudflare.evidence.length, 3);
  assert.equal(logs.length, 1);
});

test("scheduled checks report missing provider credentials as partial, not success", async () => {
  const result = await runScheduledDevOpsCheck({ DEVOPS_READONLY_CHECKS_ENABLED: "true" }, {
    adapters: { "github-ops": {}, "cloudflare-ops": {} },
    now: () => new Date("2026-12-22T12:00:00.000Z"),
    log: () => {}
  });
  assert.equal(result.ok, true);
  assert.equal(result.report.status, "partial");
  assert.equal(result.configurationReadiness.checks.githubReadToken, false);
  assert.equal(result.configurationReadiness.checks.cloudflareReadToken, false);
});

test("successful adapter responses cannot hide missing live provider configuration", async () => {
  const completed = (name) => async () => ({
    status: "completed",
    summary: name + " mock response",
    evidence: [{ reference: "mock:" + name }]
  });
  const adapters = {
    "github-ops": {
      read_branch: completed("branch"),
      read_commit: completed("commit"),
      read_workflow_runs: completed("workflow")
    },
    "cloudflare-ops": {
      read_worker_metadata: completed("worker"),
      read_deployment_status: completed("deployment"),
      read_d1_metadata: completed("d1")
    }
  };
  const result = await runScheduledDevOpsCheck({ DEVOPS_READONLY_CHECKS_ENABLED: "true" }, {
    adapters,
    now: () => new Date("2026-12-22T12:00:00.000Z"),
    log: () => {}
  });
  assert.equal(result.ok, true);
  assert.equal(result.report.status, "partial");
  assert.equal(result.report.agents.github.status, "partial");
  assert.equal(result.report.agents.cloudflare.status, "partial");
  assert.equal(result.configurationReadiness.ready, false);
});


test("end-to-end scheduled check uses real provider adapters and Boss report with read-only mocked providers", async () => {
  const calls = [];
  const sha = "b".repeat(40);
  const fetchMock = async (url, options) => {
    const parsed = new URL(String(url));
    calls.push({ url: parsed.toString(), method: options.method, hasBody: options.body !== undefined });
    if (parsed.hostname === "api.github.com") {
      if (parsed.pathname.endsWith("/branches/riri-6.0-development")) {
        return new Response(JSON.stringify({ commit: { sha } }), { status: 200 });
      }
      if (parsed.pathname.endsWith("/commits/" + sha)) {
        return new Response(JSON.stringify({ commit: { message: "E2E verified commit\nDetails" } }), { status: 200 });
      }
      if (parsed.pathname.endsWith("/actions/runs")) {
        return new Response(JSON.stringify({ workflow_runs: [{ name: "Preview tests", status: "completed", conclusion: "success" }] }), { status: 200 });
      }
    }
    if (parsed.hostname === "api.cloudflare.com") {
      if (parsed.pathname.endsWith("/workers/scripts")) {
        return new Response(JSON.stringify({ success: true, result: [{ id: "riri6-api-preview" }] }), { status: 200 });
      }
      if (parsed.pathname.endsWith("/workers/scripts/riri6-api-preview/deployments")) {
        return new Response(JSON.stringify({ success: true, result: { deployments: [{ id: "preview-only" }] } }), { status: 200 });
      }
      if (parsed.pathname.endsWith("/d1/database")) {
        return new Response(JSON.stringify({ success: true, result: [{ name: "riri6-staging-business-db" }] }), { status: 200 });
      }
    }
    return new Response(JSON.stringify({ error: "unexpected_provider_request" }), { status: 404 });
  };
  const env = {
    DEVOPS_READONLY_CHECKS_ENABLED: "true",
    GITHUB_READ_TOKEN: "test-github-read-token",
    CLOUDFLARE_READ_TOKEN: "test-cloudflare-read-token",
    CLOUDFLARE_ACCOUNT_ID: "0123456789abcdef0123456789abcdef"
  };
  const adapters = createDevOpsProviderAdapters(env, fetchMock);
  const logs = [];
  const result = await runScheduledDevOpsCheck(env, {
    adapters,
    now: () => new Date("2026-12-26T06:00:00.000Z"),
    log: value => logs.push(JSON.parse(value))
  });

  assert.equal(result.ok, true);
  assert.equal(result.state, "completed");
  assert.equal(result.report.status, "completed");
  assert.equal(result.report.agents.github.status, "completed");
  assert.equal(result.report.agents.cloudflare.status, "completed");
  assert.equal(result.report.agents.github.evidence.length, 3);
  assert.equal(result.report.agents.cloudflare.evidence.length, 3);
  assert.equal(calls.length, 7);
  assert.equal(calls.every(call => call.method === "GET" && !call.hasBody), true);
  assert.equal(calls.every(call => !call.url.includes("/riri-5") && !call.url.includes("production")), true);
  assert.equal(logs.length, 1);
  assert.equal(logs[0].event, "riri_devops_scheduled_check");
  assert.equal(logs[0].status, "completed");
});
