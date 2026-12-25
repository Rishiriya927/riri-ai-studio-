import test from "node:test";
import assert from "node:assert/strict";
import { executeOrchestratorPlan } from "../src/agents/orchestrator-executor.js";

const done = summary => ({
  status: "completed",
  summary,
  evidence: [{ kind: "source", reference: "src:reviewed" }]
});

test("runs dependent tasks only after prerequisite completion with server-derived action classes", async () => {
  const calls = [];
  const plan = { summary: "Check code", tasks: [
    { taskId: "inspect", agentId: "developer", operationId: "inspect_repository", objective: "Inspect" },
    { taskId: "review", agentId: "security", operationId: "inspect_security", objective: "Review", dependsOn: ["inspect"] }
  ] };
  const result = await executeOrchestratorPlan({
    plan,
    executeTask: async task => { calls.push([task.taskId, task.actionType]); return done(task.taskId); }
  });
  assert.deepEqual(calls, [["inspect", "read_repository"], ["review", "read_repository"]]);
  assert.equal(result.completed, 2);
});

test("blocks dependent tasks when prerequisite does not complete", async () => {
  const calls = [];
  const plan = { tasks: [
    { taskId: "first", agentId: "developer", operationId: "inspect_repository", objective: "Inspect" },
    { taskId: "second", agentId: "qa", operationId: "prepare_test_plan", objective: "Test", dependsOn: ["first"] }
  ] };
  const result = await executeOrchestratorPlan({
    plan,
    executeTask: async task => {
      calls.push(task.taskId);
      return { status: "failed", summary: "Could not inspect.", evidence: [], blockedReason: "input unavailable" };
    }
  });
  assert.deepEqual(calls, ["first"]);
  assert.equal(result.results[1].status, "blocked");
});

test("blocks high-impact agents even when the untrusted plan claims approval is unnecessary", async () => {
  let called = false;
  const result = await executeOrchestratorPlan({
    plan: { tasks: [{ taskId: "publish", agentId: "backend", operationId: "draft_api_change", objective: "Publish", requiresApproval: false, actionType: "internal" }] },
    executeTask: async () => { called = true; return done("published"); }
  });
  assert.equal(called, false);
  assert.equal(result.ok, false);
  assert.equal(result.error, "task_operation_policy_mismatch");
});

test("rejects invalid plans and unconfigured executors", async () => {
  assert.equal((await executeOrchestratorPlan({ plan: {}, executeTask: async () => done("x") })).error, "invalid_plan");
  assert.equal((await executeOrchestratorPlan({ plan: { tasks: [{ taskId: "x", agentId: "qa", operationId: "prepare_test_plan", objective: "x" }] } })).error, "executor_not_configured");
});

test("rejects adapter completion without evidence and catches executor failures", async () => {
  const plan = { tasks: [{ taskId: "x", agentId: "qa", operationId: "prepare_test_plan", objective: "Review" }] };
  const invalid = await executeOrchestratorPlan({
    plan, executeTask: async () => ({ status: "completed", summary: "Done", evidence: [] })
  });
  assert.equal(invalid.results[0].status, "failed");
  const failed = await executeOrchestratorPlan({ plan, executeTask: async () => { throw new Error("private"); } });
  assert.equal(failed.results[0].error, "task_executor_failed");
});

test("runs independent ready tasks concurrently and waits for all before dependent wave", async () => {
  let active = 0;
  let maxActive = 0;
  const calls = [];
  const plan = { summary: "Parallel specialist checks", tasks: [
    { taskId: "github", agentId: "github-ops", operationId: "read_branch", objective: "Inspect branch" },
    { taskId: "cloudflare", agentId: "cloudflare-ops", operationId: "read_worker_metadata", objective: "Inspect Worker" },
    { taskId: "summary", agentId: "qa", operationId: "prepare_test_plan", objective: "Summarize checks", dependsOn: ["github", "cloudflare"] }
  ] };
  const result = await executeOrchestratorPlan({
    plan,
    executeTask: async task => {
      active++;
      maxActive = Math.max(maxActive, active);
      calls.push(task.taskId);
      await new Promise(resolve => setTimeout(resolve, 5));
      active--;
      return done(task.taskId);
    }
  });
  assert.equal(result.completed, 3);
  assert.equal(maxActive, 2);
  assert.deepEqual(calls.slice(0, 2).sort(), ["cloudflare", "github"]);
  assert.equal(calls[2], "summary");
});
