// Regression: approval is derived from trusted agent policy, never plan metadata.
import test from "node:test";
import assert from "node:assert/strict";
import { runOrchestratorPlan } from "../src/agents/orchestrator-runtime.js";

const completed = summary => ({
  status: "completed",
  summary,
  evidence: [{ kind: "source", reference: "agent:verified" }]
});

test("runs a validated plan through trusted agent adapters in dependency order", async () => {
  const calls = [];
  const result = await runOrchestratorPlan({
    plan: {
      summary: "Run two internal agents",
      tasks: [
        { taskId: "first", agentId: "qa", operationId: "prepare_test_plan", objective: "Review acceptance criteria" },
        { taskId: "second", agentId: "security", operationId: "inspect_security", objective: "Review security", dependsOn: ["first"] }
      ]
    },
    adapters: {
      qa: async task => { calls.push(task.agentId); return completed("QA complete"); },
      security: async task => { calls.push(task.agentId); return completed("Security complete"); }
    },
    context: {
      ownerId: "owner:test",
      projectId: "project-a",
      traceId: "trace-1",
      inputByTaskId: { second: { objective: "Check security boundaries" } }
    }
  });

  assert.equal(result.ok, true);
  assert.equal(result.completed, 2);
  assert.deepEqual(calls, ["qa", "security"]);
});

test("does not invoke high-impact agents that require owner approval", async () => {
  let called = false;
  const result = await runOrchestratorPlan({
    plan: {
      summary: "Approval-gated operation",
      tasks: [{
        taskId: "publish",
        agentId: "backend",
        operationId: "draft_api_change",
        objective: "Publish externally"
      }]
    },
    adapters: { backend: async () => { called = true; return completed("Should not run"); } }
  });

  assert.equal(called, false);
  assert.equal(result.blocked, 1);
  assert.equal(result.results[0].reason, "owner_approval_required");
});

test("returns a safe failed task result when an adapter is not configured", async () => {
  const result = await runOrchestratorPlan({
    plan: {
      summary: "Missing adapter",
      tasks: [{ taskId: "missing", agentId: "qa", operationId: "prepare_test_plan", objective: "Review" }]
    },
    adapters: {},
    context: { projectId: "project-a" }
  });

  assert.equal(result.ok, true);
  assert.equal(result.failed, 1);
  assert.equal(result.results[0].result.blockedReason, "adapter_not_configured");
});

test("rejects invalid plans before invoking any adapter", async () => {
  let called = false;
  const result = await runOrchestratorPlan({
    plan: { summary: "", tasks: [] },
    adapters: { qa: async () => { called = true; return completed("Done"); } }
  });
  assert.equal(result.ok, false);
  assert.equal(result.status, 400);
  assert.equal(called, false);
});
