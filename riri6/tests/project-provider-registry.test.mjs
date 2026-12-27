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
  const wrapper = runInThisContext("(function(require,module,exports){\n" + compiled + "\n})", { filename });
  wrapper(localRequire, module, module.exports);
  return module.exports;
}

const { createProjectProviderRuntime } = loadTs("packages/provider-gateway/src/project-registry.ts");

test("RiRi provider runtime binds only project-scoped read-only credentials and resources", async () => {
  const requests = [];
  const runtime = createProjectProviderRuntime("riri-6", {
    RIRI6_GITHUB_READ_TOKEN: "github-read-token-123",
    RIRI6_CLOUDFLARE_READ_TOKEN: "cloudflare-read-token-123",
    RIRI6_CLOUDFLARE_ACCOUNT_ID: "a".repeat(32),
  }, async (url, init) => {
    requests.push({ url, init });
    return new Response(JSON.stringify({ success: true, result: [] }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  });

  assert.deepEqual(runtime.agentIds, ["project-planner", "github-developer", "cloudflare-devops"]);
  assert.deepEqual(runtime.configuredProviders, ["github-readonly", "cloudflare-readonly"]);
  assert.ok(runtime.providers);

  const operations = [
    "github.repo",
    "github.branch",
    "cloudflare.workers",
    "cloudflare.worker-deployments",
  ];
  for (const operation of operations) {
    const result = await runtime.providers.execute({
      operation,
      input: { method: "GET" },
      idempotencyKey: "project-task:" + operation,
      maxCostMinor: 0,
      currency: "INR",
    });
    assert.equal(result.status, "succeeded");
    assert.equal(result.estimatedCostMinor, 0);
  }

  assert.equal(requests.length, 4);
  assert.ok(requests.some(({ url }) => url.includes("/repos/Rishiriya927/riri-ai-studio-/branches/riri-6.0-development")));
  assert.ok(requests.some(({ url }) => url.endsWith("/repos/Rishiriya927/riri-ai-studio-")));
  assert.ok(requests.some(({ url }) => url.includes("/accounts/" + "a".repeat(32) + "/workers/scripts")));
  assert.ok(requests.some(({ url }) => url.endsWith("/workers/scripts/riri6-api-preview/deployments")));
  assert.ok(requests.every(({ init }) => init.method === "GET"));
  assert.ok(requests.some(({ init }) => init.headers.authorization === "Bearer github-read-token-123"));
  assert.ok(requests.some(({ init }) => init.headers.authorization === "Bearer cloudflare-read-token-123"));
});

test("unknown projects cannot inherit RiRi credentials or provider resource access", () => {
  const runtime = createProjectProviderRuntime("unregistered-project", {
    RIRI6_GITHUB_READ_TOKEN: "github-read-token-123",
    RIRI6_CLOUDFLARE_READ_TOKEN: "cloudflare-read-token-123",
    RIRI6_CLOUDFLARE_ACCOUNT_ID: "a".repeat(32),
  });
  assert.deepEqual(runtime.agentIds, ["project-planner"]);
  assert.deepEqual(runtime.configuredProviders, []);
  assert.equal(runtime.providers, undefined);
});

test("missing project-specific secrets leave provider specialists unclaimable", () => {
  const runtime = createProjectProviderRuntime("riri-6", {});
  assert.deepEqual(runtime.agentIds, ["project-planner"]);
  assert.deepEqual(runtime.configuredProviders, []);
  assert.equal(runtime.providers, undefined);
});

test("provider adapters reject non-GET methods and unsafe resource configuration", async () => {
  const { GitHubReadOnlyAdapter, CloudflareReadOnlyAdapter } =
    loadTs("packages/provider-gateway/src/http-adapters.ts");
  const github = new GitHubReadOnlyAdapter("github-token-123", {
    repository: "owner/repo",
    branch: "development",
  });
  await assert.rejects(() => github.execute({
    operation: "github.repo",
    input: { method: "POST" },
    idempotencyKey: "unsafe-github-call",
  }), /Only read-only GET operations/);
  assert.throws(() => new GitHubReadOnlyAdapter("github-token-123", {
    repository: "../other/repo",
    branch: "main",
  }), /valid project-scoped GitHub/);
  assert.throws(() => new CloudflareReadOnlyAdapter("cloudflare-token-123", {
    accountId: "not-an-account",
    workerScript: "riri-preview",
  }), /valid project-scoped Cloudflare/);
  assert.throws(() => new CloudflareReadOnlyAdapter("cloudflare-token-123", {
    accountId: "a".repeat(32),
    workerScript: "../other-worker",
  }), /valid project-scoped Cloudflare/);
});


test("BankSaathi receives only its own GitHub token, repository and development branch", async () => {
  const requests = [];
  const runtime = createProjectProviderRuntime("bank-saathi", {
    BANKSAATHI_GITHUB_READ_TOKEN: "bank-saathi-github-token-123",
    RIRI6_GITHUB_READ_TOKEN: "riri-github-token-123",
    RIRI6_CLOUDFLARE_READ_TOKEN: "riri-cloudflare-token-123",
    RIRI6_CLOUDFLARE_ACCOUNT_ID: "b".repeat(32),
  }, async (url, init) => {
    requests.push({ url: String(url), init });
    return new Response(JSON.stringify({ commit: { sha: "c".repeat(40) } }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  });

  assert.deepEqual(runtime.agentIds, ["project-planner", "github-developer"]);
  assert.deepEqual(runtime.configuredProviders, ["github-readonly"]);
  assert.ok(runtime.providers);
  const result = await runtime.providers.execute({
    operation: "github.branch",
    input: { method: "GET" },
    idempotencyKey: "bank-saathi-task:github.branch",
    maxCostMinor: 0,
    currency: "INR",
  });
  assert.equal(result.status, "succeeded");
  assert.equal(requests.length, 1);
  assert.ok(requests[0].url.includes("/repos/Rishiriya927/bank-saathi/branches/bank-saathi-development"));
  assert.equal(requests[0].init.headers.authorization, "Bearer bank-saathi-github-token-123");
  assert.equal(requests[0].init.headers.authorization.includes("riri-github-token-123"), false);
  assert.equal(requests.some(item => item.url.includes("cloudflare")), false);
});

test("BankSaathi cannot fall back to RiRi-only provider credentials", () => {
  const runtime = createProjectProviderRuntime("bank-saathi", {
    RIRI6_GITHUB_READ_TOKEN: "riri-github-token-123",
    RIRI6_CLOUDFLARE_READ_TOKEN: "riri-cloudflare-token-123",
    RIRI6_CLOUDFLARE_ACCOUNT_ID: "b".repeat(32),
  });
  assert.deepEqual(runtime.agentIds, ["project-planner"]);
  assert.deepEqual(runtime.configuredProviders, []);
  assert.equal(runtime.providers, undefined);
});
