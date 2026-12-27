import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import { runInThisContext } from "node:vm";

const require = createRequire(import.meta.url);
const ts = require("typescript");
const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const moduleCache = new Map();

// Load the real TypeScript source modules without adding a runtime dependency.
function loadTs(relativePath) {
  const filename = resolve(root, relativePath);
  if (moduleCache.has(filename)) return moduleCache.get(filename).exports;
  const source = readFileSync(filename, "utf8");
  const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    fileName: filename,
  }).outputText;
  const module = { exports: {} };
  moduleCache.set(filename, module);
  const localRequire = (specifier) => {
    if (!specifier.startsWith(".")) return require(specifier);
    const base = resolve(dirname(filename), specifier);
    const candidate = [base, base + ".ts", resolve(base, "index.ts")].find(existsSync);
    if (!candidate) throw new Error("Cannot resolve runtime test module: " + specifier);
    return loadTs(candidate.slice(root.length + 1));
  };
  const wrapper = runInThisContext("(function(require,module,exports){\n" + compiled + "\n})", { filename });
  wrapper(localRequire, module, module.exports);
  return module.exports;
}

const { AgentRegistry } = loadTs("packages/agent-core/src/index.ts");
const { MasterDirector } = loadTs("packages/master-director/src/index.ts");
const { createDefaultAgentRegistry } = loadTs("packages/master-director/src/registry.ts");
const { projectPlannerAgent } = loadTs("agents/project-planner/src/index.ts");
const { cloudflareDevopsAgent } = loadTs("agents/cloudflare-devops/src/index.ts");

const task = {
  id: "runtime-test-task-001",
  objective: "Review GitHub repository and Cloudflare Workers, then plan the project",
  projectId: "riri-6",
  requestedBy: "owner-test",
  currency: "INR",
};

test("real three-agent runtime coordinates one task with read-only zero-cost provider calls", async () => {
  const calls = [];
  const providers = {
    async execute(request) {
      calls.push(request);
      assert.equal(request.input.method, "GET");
      assert.equal(request.maxCostMinor, 0);
      assert.ok(request.idempotencyKey.startsWith(task.id + ":"));
      return { provider: request.operation.startsWith("github.") ? "github-readonly" : "cloudflare-readonly", status: "succeeded", output: { checked: request.operation }, estimatedCostMinor: 0, currency: "INR" };
    },
  };
  const director = new MasterDirector(createDefaultAgentRegistry(), providers);
  const result = await director.superviseTask(task, "2026-12-26T00:00:00.000Z");
  assert.equal(result.status, "succeeded");
  assert.equal(result.taskId, task.id);
  assert.deepEqual(result.summary.completedAgents.sort(), ["cloudflare-devops", "github-developer", "project-planner"]);
  assert.deepEqual(result.summary.failedAgents, []);
  assert.equal(result.summary.requiresOwnerReview, true);
  assert.equal(result.summary.providerMutationsEnabled, false);
  assert.equal(result.specialistResults.length, 3);
  for (const item of result.specialistResults) {
    assert.equal(item.taskId, task.id);
    assert.equal(item.status, "succeeded");
  }
  assert.deepEqual(calls.map((call) => call.operation).sort(), [
    "cloudflare.worker-deployments", "cloudflare.workers",
    "github.branch", "github.pull-requests", "github.recent-commits", "github.repo", "github.workflow-runs",
  ]);
});

test("Boss supervisor returns blocked when a specialist throws instead of rejecting the whole task", async () => {
  const registry = new AgentRegistry();
  registry.register(projectPlannerAgent);
  registry.register({
    id: "github-developer",
    capabilities: ["github"],
    async execute() { throw new Error("simulated provider outage"); },
  });
  registry.register(cloudflareDevopsAgent);
  const result = await new MasterDirector(registry).superviseTask(task, "2026-12-26T00:00:00.000Z");
  assert.equal(result.status, "blocked");
  assert.deepEqual(result.summary.failedAgents, ["github-developer"]);
  const failed = result.specialistResults.find((item) => item.agentId === "github-developer");
  assert.equal(failed.status, "failed");
  assert.equal(failed.taskId, task.id);
  assert.equal(failed.requiresApproval, true);
});


test("Boss blocks the task when GitHub or Cloudflare reports a failed provider result", async () => {
  const providers = {
    async execute(request) {
      const failed = request.operation === "github.recent-commits" || request.operation === "cloudflare.worker-deployments";
      return {
        provider: request.operation.startsWith("github.") ? "github-readonly" : "cloudflare-readonly",
        status: failed ? "failed" : "succeeded",
        error: failed ? "provider_unavailable" : undefined,
        estimatedCostMinor: 0,
        currency: "INR",
      };
    },
  };
  const result = await new MasterDirector(createDefaultAgentRegistry(), providers)
    .superviseTask(task, "2026-12-27T00:00:00.000Z");
  assert.equal(result.status, "blocked");
  assert.deepEqual(result.summary.failedAgents.sort(), ["cloudflare-devops", "github-developer"]);
  const github = result.specialistResults.find(item => item.agentId === "github-developer");
  const cloudflare = result.specialistResults.find(item => item.agentId === "cloudflare-devops");
  assert.equal(github.status, "failed");
  assert.deepEqual(github.output.failedOperations, ["github.recent-commits"]);
  assert.equal(cloudflare.status, "failed");
  assert.deepEqual(cloudflare.output.failedOperations, ["cloudflare.worker-deployments"]);
  assert.equal(result.summary.requiresOwnerReview, true);
  assert.equal(result.summary.providerMutationsEnabled, false);
});
