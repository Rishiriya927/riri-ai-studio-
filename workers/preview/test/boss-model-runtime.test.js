import test from "node:test";
import assert from "node:assert/strict";
import { createRiRiAgentAdapters } from "../src/agents/runtime-adapters.js";

const sha = "b".repeat(40);
const response = value => ({ ok: true, status: 200, json: async () => value });
const plan = {
  summary: "Inspect the current development branch.",
  tasks: [{
    taskId: "branch-check",
    agentId: "github-ops",
    operationId: "read_branch",
    objective: "Read the approved development branch metadata."
  }]
};

test("Boss runtime uses model-generated plan and dispatches only the validated read-only task", async () => {
  const calls = [];
  const env = {
    RIRI_BOSS_LLM_API_KEY: "model-api-key-123456",
    RIRI_BOSS_LLM_MODEL: "test-model",
    GITHUB_READ_TOKEN: "github-read-token-123"
  };
  const adapters = createRiRiAgentAdapters(env, async (url, options) => {
    calls.push({ url: String(url), method: options?.method ?? "GET" });
    if (String(url).includes("/chat/completions")) {
      return response({ choices: [{ message: { content: JSON.stringify(plan) } }] });
    }
    return response({ commit: { sha } });
  });
  const result = await adapters.orchestrator({
    input: { goal: "Please inspect the current GitHub branch." },
    context: { ownerId: "verified-owner-1", projectId: "riri-6" }
  });
  assert.equal(result.status, "completed");
  assert.equal(calls.length, 2);
  assert.equal(calls[0].method, "POST");
  assert.equal(calls[1].method, "GET");
  assert.ok(calls[1].url.includes("/repos/Rishiriya927/riri-ai-studio-/branches/riri-6.0-development"));
});

test("Boss runtime blocks malformed model output without calling specialist providers", async () => {
  const calls = [];
  const env = {
    RIRI_BOSS_LLM_API_KEY: "model-api-key-123456",
    RIRI_BOSS_LLM_MODEL: "test-model",
    GITHUB_READ_TOKEN: "github-read-token-123"
  };
  const adapters = createRiRiAgentAdapters(env, async url => {
    calls.push(String(url));
    return response({ choices: [{ message: { content: JSON.stringify({
      summary: "Attempt unsafe task",
      tasks: [{ ...plan.tasks[0], operationId: "deploy_worker" }]
    }) } }] });
  });
  const result = await adapters.orchestrator({
    input: { goal: "Inspect GitHub status." },
    context: { ownerId: "verified-owner-1", projectId: "riri-6" }
  });
  assert.equal(result.status, "blocked");
  assert.equal(result.blockedReason, "model_plan_operation_not_permitted");
  assert.equal(calls.length, 1);
});
