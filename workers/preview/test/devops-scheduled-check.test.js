import test from "node:test";
import assert from "node:assert/strict";
import { runScheduledDevOpsCheck } from "../src/agents/devops-scheduled-check.js";

test("scheduled checks remain disabled until explicitly enabled by owner", async () => {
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
    DEVOPS_AUTONOMY_ENABLED: "true",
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
  const result = await runScheduledDevOpsCheck({ DEVOPS_AUTONOMY_ENABLED: "true" }, {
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
  const result = await runScheduledDevOpsCheck({ DEVOPS_AUTONOMY_ENABLED: "true" }, {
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
