import test from "node:test";
import assert from "node:assert/strict";
import { runDevOpsAssignment, runDevOpsCheckPlan } from "../src/agents/devops-agent-runner.js";
import { createDevOpsCheckPlan } from "../src/agents/devops-team.js";

test("runs only an explicitly injected read-only provider adapter", async () => {
  let received;
  const result = await runDevOpsAssignment({
    assignment: { agentId: "github-ops", action: "read_branch", objective: "Inspect branch" },
    adapters: { "github-ops": { read_branch: async input => { received = input; return { status: "completed", summary: "Branch exists.", evidence: [{ reference: "branch:riri-6.0-development" }] }; } } }
  });
  assert.equal(result.ok, true);
  assert.equal(received.mode, "read_only");
  assert.equal(result.result.evidence[0].reference, "branch:riri-6.0-development");
});

test("refuses unconfigured providers and disallowed side effects", async () => {
  const missing = await runDevOpsAssignment({
    assignment: { agentId: "cloudflare-ops", action: "read_worker_metadata", objective: "Inspect preview" },
    adapters: {}
  });
  assert.equal(missing.error, "provider_adapter_not_configured");
  const denied = await runDevOpsAssignment({
    assignment: { agentId: "cloudflare-ops", action: "deploy_worker", objective: "Deploy" },
    adapters: { "cloudflare-ops": { deploy_worker: async () => ({ status: "completed", summary: "deployed", evidence: [] }) } }
  });
  assert.equal(denied.error, "action_not_allowed");
});

test("normalizes provider failures and rejects unbounded evidence", async () => {
  const failed = await runDevOpsAssignment({
    assignment: { agentId: "github-ops", action: "read_branch", objective: "Inspect" },
    adapters: { "github-ops": { read_branch: async () => { throw new Error("private credential details"); } } }
  });
  assert.equal(failed.error, "provider_failed");
  assert.equal(JSON.stringify(failed).includes("private credential"), false);
  const invalid = await runDevOpsAssignment({
    assignment: { agentId: "github-ops", action: "read_branch", objective: "Inspect" },
    adapters: { "github-ops": { read_branch: async () => ({ status: "completed", summary: "ok", evidence: [{ reference: "x".repeat(501) }] }) } }
  });
  assert.equal(invalid.error, "invalid_provider_result");
});

test("runs a bounded read-only plan sequentially and reports unavailable adapters", async () => {
  const plan = createDevOpsCheckPlan({ repository: "Rishiriya927/riri-ai-studio-", branch: "riri-6.0-development" }).plan;
  const result = await runDevOpsCheckPlan({ plan, adapters: { "github-ops": { read_branch: async () => ({ status: "completed", summary: "Branch checked.", evidence: [{ reference: "branch:checked" }] }) } } });
  assert.equal(result.ok, true);
  assert.equal(result.results.length, 6);
  assert.equal(result.results[0].status, "completed");
  assert.equal(result.results[2].status, "unavailable");
});

test("rejects non-development or non-read-only plans", async () => {
  const result = await runDevOpsCheckPlan({ plan: { mode: "write", branch: "main", assignments: [] }, adapters: {} });
  assert.equal(result.error, "invalid_check_plan");
});

test("aborts provider work when the assignment timeout is reached", async () => {
  let signal;
  const result = await runDevOpsAssignment({
    assignment: { agentId: "github-ops", action: "read_branch", objective: "Inspect branch" },
    timeoutMs: 5,
    adapters: {
      "github-ops": {
        read_branch: input => new Promise((resolve, reject) => {
          signal = input.signal;
          input.signal.addEventListener("abort", () => reject(new Error("aborted")), { once: true });
        })
      }
    }
  });
  assert.equal(result.error, "provider_timeout");
  assert.equal(signal.aborted, true);
});
