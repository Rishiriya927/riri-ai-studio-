import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const read = (path) => readFileSync(fileURLToPath(new URL(path, import.meta.url)), "utf8");
const api = read("../apps/api-worker/src/index.ts");
const registry = read("../packages/master-director/src/registry.ts");

test("API agent catalogue is derived from the shared three-agent registry", () => {
  assert.match(api, /createDefaultAgentRegistry\(\)\.list\(\)/);
  assert.match(api, /registeredAgents\.map\(\(agent\)/);
  assert.match(api, /execution: "not_connected"/);
  for (const id of ["project-planner", "github-developer", "cloudflare-devops"]) {
    assert.match(registry, new RegExp("registry\\.register\\(" + ({ "project-planner": "projectPlannerAgent", "github-developer": "githubDeveloperAgent", "cloudflare-devops": "cloudflareDevopsAgent" }[id]) + "\\)" ));
  }
});

test("task submission requires a project scope and a registered agent", () => {
  assert.match(api, /!objective \|\| !agentId \|\| !projectId/);
  assert.match(api, /registeredAgents\.some\(\(agent\) => agent\.id === agentId\)/);
  assert.match(api, /Unknown agentId/);
  assert.match(api, /projectId are required/);
});

test("API exposes an owner-authorized, project-scoped execution path for registered agents", () => {
  assert.match(api, /runAgent\(agent,\s*\{/);
  assert.match(api, /\/api\/tasks\\\/\[a-f0-9-\]\{36\}\\\/execute/);
  assert.match(api, /Only queued tasks can be executed/);
  assert.match(api, /Task project scope is invalid/);
  assert.match(api, /executionMode: "in-process-provider-free"/);
  assert.match(api, /tasks:submit/);
});
