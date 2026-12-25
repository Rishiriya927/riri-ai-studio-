import test from "node:test";
import assert from "node:assert/strict";
import { buildRiRiBossPlanWithModel, validateModelPlan } from "../src/agents/boss-model-planner.js";

const configured = {
  RIRI_BOSS_LLM_API_KEY: "test-api-key-123456",
  RIRI_BOSS_LLM_MODEL: "test-model"
};
const modelResponse = value => ({
  ok: true,
  status: 200,
  json: async () => ({ choices: [{ message: { content: JSON.stringify(value) } }] })
});
const safePlan = {
  summary: "Inspect the approved GitHub branch.",
  tasks: [{
    taskId: "branch-check",
    agentId: "github-ops",
    operationId: "read_branch",
    objective: "Read the current approved development branch metadata."
  }]
};

test("uses deterministic local planning when no model credentials are configured", async () => {
  let calls = 0;
  const result = await buildRiRiBossPlanWithModel({
    goal: "Inspect the GitHub repository and recent CI results.",
    env: {},
    fetchImpl: async () => { calls += 1; throw new Error("must_not_call"); }
  });
  assert.equal(result.ok, true);
  assert.equal(calls, 0);
  assert.equal(result.plan.tasks.length, 3);
});

test("calls an OpenAI-compatible endpoint and returns only policy-approved tasks", async () => {
  const calls = [];
  const result = await buildRiRiBossPlanWithModel({
    goal: "Check the current GitHub branch.",
    env: configured,
    fetchImpl: async (url, options) => {
      calls.push({ url: String(url), options });
      return modelResponse(safePlan);
    }
  });
  assert.equal(result.ok, true);
  assert.deepEqual(result.plan, safePlan);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, "https://api.openai.com/v1/chat/completions");
  assert.equal(calls[0].options.method, "POST");
  assert.equal(calls[0].options.headers.Authorization, "Bearer " + configured.RIRI_BOSS_LLM_API_KEY);
  const body = JSON.parse(calls[0].options.body);
  assert.equal(body.model, "test-model");
  assert.deepEqual(body.response_format, { type: "json_object" });
  assert.equal(body.messages[1].content, JSON.stringify({ goal: "Check the current GitHub branch." }));
});

test("rejects high-impact goals before making any model request", async () => {
  let calls = 0;
  const result = await buildRiRiBossPlanWithModel({
    goal: "Deploy the Worker to production.",
    env: configured,
    fetchImpl: async () => { calls += 1; return modelResponse(safePlan); }
  });
  assert.equal(result.ok, false);
  assert.equal(result.error, "owner_approval_required_for_high_impact_goal");
  assert.equal(calls, 0);
});

test("rejects model-proposed write, deploy, migration and unknown operations", async () => {
  const unsafe = [
    { ...safePlan, tasks: [{ ...safePlan.tasks[0], operationId: "deploy_worker" }] },
    { ...safePlan, tasks: [{ ...safePlan.tasks[0], operationId: "write_d1" }] },
    { ...safePlan, tasks: [{ ...safePlan.tasks[0], agentId: "orchestrator", operationId: "plan_work" }] },
    { ...safePlan, tasks: [{ ...safePlan.tasks[0], unexpected: true }] }
  ];
  for (const value of unsafe) {
    const result = await buildRiRiBossPlanWithModel({
      goal: "Inspect the GitHub branch.",
      env: configured,
      fetchImpl: async () => modelResponse(value)
    });
    assert.equal(result.ok, false);
  }
});

test("rejects duplicate task IDs, empty tasks, too many tasks and oversized objectives", () => {
  assert.equal(validateModelPlan({ ...safePlan, tasks: [] }).ok, false);
  assert.equal(validateModelPlan({ ...safePlan, tasks: Array(13).fill(safePlan.tasks[0]) }).ok, false);
  assert.equal(validateModelPlan({ ...safePlan, tasks: [safePlan.tasks[0], safePlan.tasks[0]] }).ok, false);
  assert.equal(validateModelPlan({ ...safePlan, tasks: [{ ...safePlan.tasks[0], objective: "x".repeat(801) }] }).ok, false);
});

test("rejects malformed model JSON, HTTP errors and incomplete configuration", async () => {
  const malformed = await buildRiRiBossPlanWithModel({
    goal: "Inspect the branch.", env: configured,
    fetchImpl: async () => ({ ok: true, json: async () => ({ choices: [{ message: { content: "not json" } }] }) })
  });
  assert.equal(malformed.error, "model_planner_invalid_json");
  const httpError = await buildRiRiBossPlanWithModel({
    goal: "Inspect the branch.", env: configured,
    fetchImpl: async () => ({ ok: false })
  });
  assert.equal(httpError.error, "model_planner_http_error");
  const incomplete = await buildRiRiBossPlanWithModel({
    goal: "Inspect the branch.", env: { RIRI_BOSS_LLM_API_KEY: "short" }
  });
  assert.equal(incomplete.error, "model_planner_configuration_incomplete");
});

test("requires HTTPS and rejects local/private model endpoints", async () => {
  for (const baseUrl of ["http://example.com/v1", "https://localhost/v1", "https://127.0.0.1/v1", "https://192.168.1.10/v1"]) {
    const result = await buildRiRiBossPlanWithModel({
      goal: "Inspect the branch.",
      env: { ...configured, RIRI_BOSS_LLM_BASE_URL: baseUrl },
      fetchImpl: async () => modelResponse(safePlan)
    });
    assert.equal(result.ok, false, baseUrl);
    assert.equal(result.error, "model_planner_endpoint_invalid");
  }
});

test("fails closed when model transport fails", async () => {
  const result = await buildRiRiBossPlanWithModel({
    goal: "Inspect the branch.",
    env: configured,
    fetchImpl: async () => { throw new Error("network down"); }
  });
  assert.equal(result.ok, false);
  assert.equal(result.error, "model_planner_request_failed");
});
