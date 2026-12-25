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

const { createBankSaathiDirector, BANKSAATHI_PROJECT_ID, BANKSAATHI_REPOSITORY } =
  loadTs("packages/master-director/src/bank-saathi-runtime.ts");

const task = {
  id: "bank-saathi-runtime-001",
  objective: "Plan BankSaathi and inspect its GitHub repository and Cloudflare environment",
  projectId: BANKSAATHI_PROJECT_ID,
  requestedBy: "owner-test",
  currency: "INR",
};

test("BankSaathi runtime runs all specialists concurrently and scopes GitHub reads to its own repository", async () => {
  const calls = [];
  const runtime = createBankSaathiDirector({
    async execute(request) {
      calls.push(request);
      return {
        provider: "mock-readonly",
        status: "succeeded",
        output: { operation: request.operation, repository: request.input.repositoryFullName },
        estimatedCostMinor: 0,
        currency: "INR",
      };
    },
  });

  const result = await runtime.superviseTask(task, "2026-12-26T00:00:00.000Z");

  assert.equal(result.status, "blocked", "Cloudflare must fail closed until BankSaathi resources are registered");
  assert.deepEqual(result.summary.expectedAgents.sort(), [
    "cloudflare-devops", "github-developer", "project-planner",
  ]);
  assert.deepEqual(result.summary.completedAgents.sort(), ["github-developer", "project-planner"]);
  assert.deepEqual(result.summary.failedAgents, ["cloudflare-devops"]);
  assert.equal(result.specialistResults.length, 3);
  assert.equal(result.summary.providerMutationsEnabled, false);

  assert.equal(calls.length, 5);
  for (const call of calls) {
    assert.ok(call.operation.startsWith("github."));
    assert.equal(call.input.method, "GET");
    assert.equal(call.input.projectId, BANKSAATHI_PROJECT_ID);
    assert.equal(call.input.repositoryFullName, BANKSAATHI_REPOSITORY);
    assert.equal(call.maxCostMinor, 0);
  }
});

test("BankSaathi runtime rejects another project's task before any provider call", async () => {
  let providerCalls = 0;
  const runtime = createBankSaathiDirector({
    async execute() {
      providerCalls += 1;
      throw new Error("Provider must not be called for a foreign project");
    },
  });

  await assert.rejects(
    runtime.superviseTask({ ...task, projectId: "riri-6" }, "2026-12-26T00:00:00.000Z"),
    /BankSaathi runtime accepts only projectId=bank-saathi/
  );
  assert.equal(providerCalls, 0);
});

test("BankSaathi runtime without provider credentials stays in local plan-only mode", async () => {
  const runtime = createBankSaathiDirector();
  const result = await runtime.superviseTask(task, "2026-12-26T00:00:00.000Z");

  assert.equal(result.status, "succeeded");
  assert.deepEqual(result.summary.completedAgents.sort(), [
    "cloudflare-devops", "github-developer", "project-planner",
  ]);
  assert.equal(result.summary.providerMutationsEnabled, false);
  for (const item of result.specialistResults) {
    assert.equal(item.status, "succeeded");
    assert.equal(item.estimatedCostMinor, 0);
  }
});
