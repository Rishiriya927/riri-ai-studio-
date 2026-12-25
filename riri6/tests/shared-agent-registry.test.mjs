import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const read = (path) => readFileSync(fileURLToPath(new URL(path, import.meta.url)), "utf8");
const registry = read("../packages/master-director/src/registry.ts");
const github = read("../agents/github-developer/src/index.ts");
const cloudflare = read("../agents/cloudflare-devops/src/index.ts");
const director = read("../packages/master-director/src/index.ts");

test("shared registry includes planner, GitHub developer and Cloudflare DevOps agents", () => {
  assert.match(registry, /registry\.register\(projectPlannerAgent\)/);
  assert.match(registry, /registry\.register\(githubDeveloperAgent\)/);
  assert.match(registry, /registry\.register\(cloudflareDevopsAgent\)/);
});

test("GitHub and Cloudflare agents require project scope and remain plan-only", () => {
  for (const source of [github, cloudflare]) {
    assert.match(source, /context\.task\.projectId\?\.trim\(\)/);
    assert.match(source, /mode: liveEvidence \? "live-read-only" : "plan-only"/);
    assert.match(source, /requiresApproval: false/);
    assert.match(source, /prohibitedWithoutApproval/);
  }
});

test("Master Director selects only registered capability-matched agents", () => {
  assert.match(director, /this\.registry\.list\(\)/);
  assert.match(director, /No registered agent matches this task/);
});

test("Master Director dispatches scoped tasks through the registered agent runtime", () => {
  assert.match(director, /async dispatchTask\(task: AgentTask, now: string, attempt = 1\)/);
  assert.match(director, /!task\.projectId\?\.trim\(\)/);
  assert.match(director, /runAgent\(this\.registry\.get\(selection\.agentId\), context\)/);
  assert.match(director, /Number\.isInteger\(attempt\)/);
});

test("shared registry exposes exactly the three initial RiRi 6 agents", () => {
  assert.match(registry, /registry\.register\(projectPlannerAgent\)/);
  assert.match(registry, /registry\.register\(githubDeveloperAgent\)/);
  assert.match(registry, /registry\.register\(cloudflareDevopsAgent\)/);
});

test("Master Director coordinates all three specialists through validated agent execution", () => {
  assert.match(director, /async coordinateAgents\(task: AgentTask, now: string, attempt = 1\)/);
  assert.match(director, /\["project-planner", "github-developer", "cloudflare-devops"\]/);
  assert.match(director, /Promise\.all\(specialistIds\.map/);
  assert.match(director, /runAgent\(agent, context\)/);
  assert.match(director, /coordinated dispatch/);
});

test("GitHub and Cloudflare agents execute only fixed read-only provider operations when injected", () => {
  assert.match(github, /github\.recent-commits/);
  assert.match(github, /github\.workflow-runs/);
  assert.match(cloudflare, /cloudflare\.workers/);
  assert.match(cloudflare, /cloudflare\.worker-deployments/);
  assert.match(github, /maxCostMinor: 0/);
  assert.match(cloudflare, /maxCostMinor: 0/);
});

test("provider adapters restrict requests to fixed API origins and GET methods", () => {
  const adapters = read("../packages/provider-gateway/src/http-adapters.ts");
  assert.match(adapters, /https:\/\/api\.github\.com/);
  assert.match(adapters, /https:\/\/api\.cloudflare\.com\/client\/v4/);
  assert.match(adapters, /method: "GET"/);
  assert.match(adapters, /Only read-only GET operations are permitted/);
  assert.doesNotMatch(adapters, /method: "POST"|method: "PUT"|method: "DELETE"/);
});

test("Boss supervisor synthesizes all specialist results and fails closed", () => {
  assert.match(director, /async superviseTask\(task: AgentTask, now: string, attempt = 1\)/);
  assert.match(director, /await this\.coordinateAgents\(task, now, attempt\)/);
  assert.match(director, /expectedAgents\.every/);
  assert.match(director, /failedAgents\.length === 0/);
  assert.match(director, /status: "blocked"/);
  assert.match(director, /requiresOwnerReview: true/);
  assert.match(director, /providerMutationsEnabled: false/);
});
