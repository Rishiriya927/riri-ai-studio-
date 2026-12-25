import test from "node:test";
import assert from "node:assert/strict";
import { AGENTS } from "../src/agents/registry.js";
import { trustedOperationPolicyForAgent } from "../src/agents/operation-policy.js";
import { validateOrchestratorPlan } from "../src/agents/orchestrator-plan.js";
import { createRiRiAgentAdapters, runRiRiBossPlan } from "../src/agents/runtime-adapters.js";
import { runOrchestratorPlan } from "../src/agents/orchestrator-runtime.js";

const sha = "a".repeat(40);
const json = value => ({ ok: true, status: 200, json: async () => value });

test("registers GitHub and Cloudflare agents with bounded read-only operations", () => {
  for (const id of ["github-ops", "cloudflare-ops"]) {
    assert.ok(AGENTS.some(agent => agent.id === id));
  }
  for (const operation of ["read_branch", "read_commit", "read_workflow_runs", "read_workflow_jobs", "read_job_logs"]) {
    assert.deepEqual(trustedOperationPolicyForAgent("github-ops", operation), {
      agentId: "github-ops", operationId: operation, actionType: "read_repository", requiresApproval: false
    });
  }
  for (const operation of ["read_worker_metadata", "read_d1_metadata", "read_deployment_status", "read_logs"]) {
    assert.deepEqual(trustedOperationPolicyForAgent("cloudflare-ops", operation), {
      agentId: "cloudflare-ops", operationId: operation, actionType: "read_repository", requiresApproval: false
    });
  }
  assert.equal(trustedOperationPolicyForAgent("github-ops", "merge_pull_request"), null);
  assert.equal(trustedOperationPolicyForAgent("cloudflare-ops", "deploy_worker"), null);
});

test("validates and routes a GitHub plus Cloudflare read-only plan through trusted adapters", async () => {
  const calls = [];
  const fetchImpl = async (url, options) => {
    calls.push({ url: String(url), method: options?.method ?? "GET" });
    if (String(url).includes("/branches/")) return json({ commit: { sha } });
    if (String(url).includes("/workers/scripts")) return json({ success: true, result: [{ id: "riri6-api-preview" }] });
    throw new Error("unexpected_provider_request");
  };
  const adapters = createRiRiAgentAdapters({
    GITHUB_READ_TOKEN: "github-read-token-123",
    CLOUDFLARE_READ_TOKEN: "cloudflare-read-token-123",
    CLOUDFLARE_ACCOUNT_ID: "a".repeat(32)
  }, fetchImpl);
  const plan = {
    summary: "Read-only operations check",
    tasks: [
      { taskId: "branch", agentId: "github-ops", operationId: "read_branch", objective: "Inspect RiRi branch" },
      { taskId: "worker", agentId: "cloudflare-ops", operationId: "read_worker_metadata", objective: "Inspect preview Worker" }
    ]
  };
  const result = await runOrchestratorPlan({ plan, adapters, context: { projectId: "riri-6", ownerId: "owner-test" } });
  assert.equal(result.ok, true);
  assert.equal(result.results.length, 2);
  assert.ok(result.results.every(item => item.status === "completed"));
  assert.ok(result.results.every(item => item.result.evidence.every(entry => entry.kind === "source")));
  assert.equal(calls.length, 2);
  assert.ok(calls.every(call => call.method === "GET"));
});

test("blocks Banking App context before either provider is called", async () => {
  let calls = 0;
  const adapters = createRiRiAgentAdapters({
    GITHUB_READ_TOKEN: "github-read-token-123",
    CLOUDFLARE_READ_TOKEN: "cloudflare-read-token-123",
    CLOUDFLARE_ACCOUNT_ID: "a".repeat(32)
  }, async () => { calls += 1; throw new Error("must_not_call"); });
  const plan = {
    summary: "Cross-project attempt",
    tasks: [{ taskId: "branch", agentId: "github-ops", operationId: "read_branch", objective: "Inspect branch" }]
  };
  const result = await runOrchestratorPlan({ plan, adapters, context: { projectId: "banking-app" } });
  assert.equal(result.ok, true);
  assert.equal(result.results[0].status, "blocked");
  assert.equal(calls, 0);
});

test("rejects deployment and merge attempts at trusted plan validation", () => {
  const github = validateOrchestratorPlan({
    summary: "Unsafe merge",
    tasks: [{ taskId: "merge", agentId: "github-ops", operationId: "merge_pull_request", objective: "Merge PR" }]
  });
  const cloudflare = validateOrchestratorPlan({
    summary: "Unsafe deploy",
    tasks: [{ taskId: "deploy", agentId: "cloudflare-ops", operationId: "deploy_worker", objective: "Deploy Worker" }]
  });
  assert.equal(github.ok, false);
  assert.equal(cloudflare.ok, false);
});


test("Boss Agent composes both specialist adapters under trusted RiRi project scope", async () => {
  const calls = [];
  const fetchImpl = async (url, options) => {
    calls.push({ url: String(url), method: options?.method ?? "GET" });
    if (String(url).includes("/branches/")) return json({ commit: { sha } });
    if (String(url).includes("/workers/scripts")) return json({ success: true, result: [{ id: "riri6-api-preview" }] });
    throw new Error("unexpected_provider_request");
  };
  const result = await runRiRiBossPlan({
    env: {
      GITHUB_READ_TOKEN: "github-read-token-123",
      CLOUDFLARE_READ_TOKEN: "cloudflare-read-token-123",
      CLOUDFLARE_ACCOUNT_ID: "a".repeat(32)
    },
    ownerId: "verified-owner-1",
    projectId: "riri-6",
    plan: {
      summary: "Boss Agent coordinates safe infrastructure checks",
      tasks: [
        { taskId: "github", agentId: "github-ops", operationId: "read_branch", objective: "Check development branch" },
        { taskId: "cloudflare", agentId: "cloudflare-ops", operationId: "read_worker_metadata", objective: "Check preview Worker" }
      ]
    },
    fetchImpl
  });
  assert.equal(result.ok, true);
  assert.equal(result.completed, 2);
  assert.equal(calls.length, 2);
  assert.ok(calls.every(call => call.method === "GET"));
});

test("Boss Agent fails closed for Banking App until a separate project runtime is registered", async () => {
  let calls = 0;
  const result = await runRiRiBossPlan({
    env: {
      GITHUB_READ_TOKEN: "github-read-token-123",
      CLOUDFLARE_READ_TOKEN: "cloudflare-read-token-123",
      CLOUDFLARE_ACCOUNT_ID: "a".repeat(32)
    },
    ownerId: "verified-owner-1",
    projectId: "banking-app",
    plan: {
      summary: "Cross-project request",
      tasks: [{ taskId: "github", agentId: "github-ops", operationId: "read_branch", objective: "Read branch" }]
    },
    fetchImpl: async () => { calls += 1; throw new Error("must_not_call"); }
  });
  assert.equal(result.ok, false);
  assert.equal(result.status, 403);
  assert.equal(result.error, "project_runtime_not_registered");
  assert.equal(calls, 0);
});

test("Boss Agent rejects missing trusted project context before planning", async () => {
  const result = await runRiRiBossPlan({
    env: {},
    projectId: "riri-6",
    plan: { summary: "Missing scope", tasks: [] }
  });
  assert.equal(result.ok, false);
  assert.equal(result.status, 401);
  assert.equal(result.error, "verified_owner_context_required");
});
