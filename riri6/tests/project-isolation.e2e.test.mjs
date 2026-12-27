import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import { runInThisContext } from "node:vm";

const require = createRequire(import.meta.url);
const ts = require("typescript");
const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const cache = new Map();

function loadTs(relativePath) {
  const filename = resolve(root, relativePath);
  if (cache.has(filename)) return cache.get(filename).exports;
  const source = readFileSync(filename, "utf8");
  const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    fileName: filename,
  }).outputText;
  const module = { exports: {} };
  cache.set(filename, module);
  const localRequire = (specifier) => {
    if (!specifier.startsWith(".")) return require(specifier);
    const base = resolve(dirname(filename), specifier);
    const candidate = [base, base + ".ts", resolve(base, "index.ts")].find(existsSync);
    if (!candidate) throw new Error("Cannot resolve runtime test module: " + specifier);
    return loadTs(candidate.slice(root.length + 1));
  };
  runInThisContext("(function(require,module,exports){\n" + compiled + "\n})", { filename })(
    localRequire, module, module.exports
  );
  return module.exports;
}

const { ProjectWorkspaceRegistry } = loadTs("packages/project-workspaces/src/index.ts");
const { createBankSaathiDirector, BANKSAATHI_PROJECT_ID, BANKSAATHI_REPOSITORY } =
  loadTs("packages/master-director/src/bank-saathi-runtime.ts");

test("RiRi and BankSaathi workspaces have distinct project, repository and isolation identities", () => {
  const workspaces = new ProjectWorkspaceRegistry();
  const riri = workspaces.register({
    projectId: "riri-6",
    name: "RiRi 6.0",
    repository: "Rishiriya927/riri-ai-studio-",
    developmentBranch: "riri-6.0-development",
    platforms: ["github", "cloudflare"],
  });
  const bank = workspaces.register({
    projectId: BANKSAATHI_PROJECT_ID,
    name: "BankSaathi",
    repository: BANKSAATHI_REPOSITORY,
    developmentBranch: "bank-saathi-development",
    platforms: ["github"],
  });

  assert.notEqual(riri.projectId, bank.projectId);
  assert.notEqual(riri.repository, bank.repository);
  assert.notEqual(riri.isolationKey, bank.isolationKey);
  assert.equal(riri.developmentBranch, "riri-6.0-development");
  assert.equal(bank.developmentBranch, "bank-saathi-development");
  assert.throws(() => workspaces.assertTaskScope(riri.projectId, bank.projectId), /cross-project access is denied/);
  assert.throws(() => workspaces.assertTaskScope(bank.projectId, riri.projectId), /cross-project access is denied/);
});

test("BankSaathi agent provider calls are pinned to its own repository and project", async () => {
  const calls = [];
  const director = createBankSaathiDirector({
    async execute(request) {
      calls.push(request);
      return {
        provider: "test-read-only",
        status: "succeeded",
        output: { operation: request.operation },
        estimatedCostMinor: 0,
        currency: "INR",
      };
    },
  });
  const result = await director.superviseTask({
    id: "bank-saathi-isolation-001",
    objective: "Review GitHub repository and recent commits",
    projectId: BANKSAATHI_PROJECT_ID,
    requestedBy: "owner-test",
    currency: "INR",
  }, "2026-12-26T00:00:00.000Z");

  assert.equal(result.status, "blocked", "Cloudflare remains fail-closed until BankSaathi resources are registered");
  assert.ok(calls.length > 0);
  for (const call of calls) {
    assert.equal(call.input.projectId, BANKSAATHI_PROJECT_ID);
    assert.equal(call.input.repositoryFullName, BANKSAATHI_REPOSITORY);
    assert.equal(call.input.method, "GET");
    assert.equal(call.maxCostMinor, 0);
    assert.ok(call.operation.startsWith("github."));
  }
});

test("BankSaathi runtime rejects RiRi task IDs before provider access and fails closed for Cloudflare", async () => {
  let providerCalls = 0;
  const director = createBankSaathiDirector({
    async execute() {
      providerCalls++;
      throw new Error("unexpected provider call");
    },
  });
  await assert.rejects(
    director.superviseTask({
      id: "riri-foreign-task-001",
      objective: "Inspect RiRi repository",
      projectId: "riri-6",
      requestedBy: "owner-test",
      currency: "INR",
    }, "2026-12-26T00:00:00.000Z"),
    /BankSaathi runtime accepts only projectId=bank-saathi/
  );
  assert.equal(providerCalls, 0);

  const cloudflareResult = await director.superviseTask({
    id: "bank-saathi-cloudflare-001",
    objective: "Inspect Cloudflare account resources",
    projectId: BANKSAATHI_PROJECT_ID,
    requestedBy: "owner-test",
    currency: "INR",
  }, "2026-12-26T00:00:00.000Z");
  assert.equal(cloudflareResult.status, "blocked");
  assert.ok(cloudflareResult.summary.failedAgents.includes("cloudflare-devops"));
});

test("D1 queue predicates and worker entry point retain project scope end to end", () => {
  const queue = readFileSync(resolve(root, "packages/task-queue/src/d1-task-queue.ts"), "utf8");
  const worker = readFileSync(resolve(root, "packages/task-queue/src/worker.ts"), "utf8");
  const api = readFileSync(resolve(root, "apps/api-worker/src/index.ts"), "utf8");

  assert.match(queue, /status='queued' AND project_id=\?/);
  assert.match(queue, /WHERE id=\?[\s\S]*project_id=\?[\s\S]*status='running'/);
  assert.match(queue, /WHERE id=\?[\s\S]*project_id=\?[\s\S]*claim_token=\?/);
  assert.match(worker, /projectId: input\.projectId/);
  assert.match(api, /SELECT DISTINCT project_id FROM agent_tasks/);
  assert.match(api, /projectId,\s*\/\/ Only agents with a trusted, project-specific read-only provider binding are claimable\./);\n  assert.match(api, /agentIds: providerRuntime\.agentIds/);
  assert.match(api, /task: \{ id: task\.id, projectId: task\.project_id/);
});
