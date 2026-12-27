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

test("API execution endpoint queues owner-authorized project-scoped work for the scheduled worker", () => {
  assert.ok(api.includes("url.pathname.match(/^\\/api\\/tasks\\/([a-f0-9-]{36})\\/execute$/i)"));
  assert.match(api, /task\.execution_requested/);
  assert.match(api, /scheduled-d1-queue/);
  assert.match(api, /Task project scope is invalid/);
  assert.doesNotMatch(api, /executionMode: "in-process-provider-free"/);
});


test("scheduled queue injects only the trusted project-scoped provider runtime", () => {
  assert.match(api, /createProjectProviderRuntime\(projectId, env\)/);
  assert.match(api, /agentIds: providerRuntime\.agentIds/);
  assert.match(api, /providers: providerRuntime\.providers/);
  assert.match(api, /RIRI6_GITHUB_READ_TOKEN/);
  assert.match(api, /RIRI6_CLOUDFLARE_READ_TOKEN/);
  assert.doesNotMatch(api, /agentIds: \["project-planner",\s*"github-developer",\s*"cloudflare-devops"\]/);
});
