import test from "node:test";
import assert from "node:assert/strict";
import { createRiRiAgentAdapters } from "../src/agents/runtime-adapters.js";
import { executeAgentAdapter } from "../src/agents/agent-adapter-registry.js";

const sha = "a".repeat(40);
const response = value => ({
  ok: true,
  status: 200,
  json: async () => value
});

test("registers the GitHub Developer Agent under the trusted developer ID", async () => {
  const calls = [];
  const adapters = createRiRiAgentAdapters({ GITHUB_READ_TOKEN: "read-token-123" }, async (url, options) => {
    calls.push({ url, options });
    return response({ commit: { sha } });
  });
  const result = await executeAgentAdapter({
    adapters,
    context: { projectId: "riri-6" },
    task: {
      projectId: "riri-6",
      agentId: "developer",
      operationId: "inspect_repository",
      objective: "Inspect the current RiRi development branch",
      input: { objective: "Inspect the current RiRi development branch", files: [] },
      idempotencyKey: "developer-inspect-1"
    }
  });
  assert.equal(result.ok, true);
  assert.equal(result.result.status, "completed");
  assert.equal(calls.length, 1);
  assert.match(calls[0].url, /riri-6\.0-development/);
  assert.equal(calls[0].options.method, "GET");
});

test("fails closed when the authenticated project context is outside RiRi 6", async () => {
  let called = false;
  const adapters = createRiRiAgentAdapters({ GITHUB_READ_TOKEN: "read-token-123" }, async () => {
    called = true;
    throw new Error("provider must not be called");
  });
  const result = await executeAgentAdapter({
    adapters,
    context: { projectId: "banking-app" },
    task: {
      projectId: "banking-app",
      agentId: "developer",
      operationId: "inspect_repository",
      objective: "Inspect a repository",
      input: { objective: "Inspect a repository", files: [] },
      idempotencyKey: "developer-inspect-2"
    }
  });
  assert.equal(result.ok, true);
  assert.equal(result.result.status, "blocked");
  assert.equal(result.result.blockedReason, "project_scope_mismatch");
  assert.equal(called, false);
});

test("does not register a provider adapter without a read-only token", () => {
  const adapters = createRiRiAgentAdapters({});
  assert.equal(adapters.developer, undefined);
});

import { createRiRiTaskExecutor } from "../src/agents/runtime-adapters.js";

test("claimed RiRi project ID reaches GitHub adapter through trusted task executor context", async () => {
  const calls = [];
  const execute = createRiRiTaskExecutor({ GITHUB_READ_TOKEN: "github-read-token-123" }, async (url, options) => {
    calls.push({ url: String(url), method: options?.method ?? "GET" });
    return response({ commit: { sha } });
  });
  const result = await execute({
    taskId: "task-1", projectId: "riri-6", agentId: "github-ops",
    operationId: "read_branch", objective: "Inspect approved RiRi branch", input: {}
  });
  assert.equal(result.status, "completed");
  assert.equal(result.evidence.length, 1);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].method, "GET");
});

test("claimed Banking App project is blocked before provider access", async () => {
  let calls = 0;
  const execute = createRiRiTaskExecutor({ GITHUB_READ_TOKEN: "github-read-token-123" }, async () => {
    calls += 1;
    throw new Error("must_not_call");
  });
  const result = await execute({
    taskId: "task-2", projectId: "banking-app", agentId: "github-ops",
    operationId: "read_branch", objective: "Attempt cross-project read", input: {}
  });
  assert.equal(result.status, "blocked");
  assert.equal(result.blockedReason, "project_scope_mismatch");
  assert.equal(calls, 0);
});

test("claimed task executor rejects missing trusted project scope", async () => {
  let calls = 0;
  const execute = createRiRiTaskExecutor({}, async () => { calls += 1; });
  const result = await execute({
    taskId: "task-3", projectId: "", agentId: "github-ops",
    operationId: "read_branch", objective: "Missing scope", input: {}
  });
  assert.equal(result.status, "blocked");
  assert.equal(result.blockedReason, "invalid_task_scope");
  assert.equal(calls, 0);
});

import { consumeRiRiAgentTaskBatch, runRiRiBossPlan } from "../src/agents/runtime-adapters.js";

test("composes claimed-task consumer, GitHub developer adapter and durable result audit", async () => {
  const providerCalls = [];
  const env = {
    GITHUB_READ_TOKEN: "github-read-token-123",
    RIRI6_DB: {
      prepare(sql) {
        return { bind(...args) { return { sql, args }; } };
      },
      async batch(statements) {
        assert.equal(statements.length, 4);
        assert.match(statements[0].sql, /UPDATE workflow_runs/);
        assert.match(statements[1].sql, /UPDATE agent_tasks.*project_id/s);
        assert.match(statements[2].sql, /INSERT INTO audit_logs.*SELECT.*WHERE EXISTS/s);
        assert.equal(statements[2].args[1], "verified-owner-1");
        assert.equal(statements[2].args[5], "riri-6");
        return statements.map(() => ({ success: true, meta: { changes: 1 } }));
      }
    }
  };
  const claims = [{
    ok: true,
    task: {
      taskId: "task-123",
      workflowId: "workflow-123",
      projectId: "riri-6",
      agentId: "github-ops",
      operationId: "read_branch",
      actionType: "read_repository",
      requiresApproval: false,
      objective: "Inspect the current RiRi branch",
      status: "running",
      claimToken: "claim-token-fixture",
      leaseExpiresAt: "2027-01-01T00:02:00.000Z",
      claimToken: "claim-token-runtime",
      leaseExpiresAt: "2027-01-01T00:02:00.000Z",
      input: { objective: "Inspect the current RiRi branch", files: [] }
    }
  }, null];
  const result = await consumeRiRiAgentTaskBatch({
    env,
    actorId: "verified-owner-1",
    projectId: "riri-6",
    batchSize: 2,
    claimNextTask: async () => claims.shift(),
    now: () => new Date("2026-12-25T00:00:00.000Z"),
    fetchImpl: async url => { providerCalls.push(String(url)); return response({ commit: { sha } }); }
  });
  assert.equal(result.ok, true);
  assert.equal(result.processedCount, 1);
  assert.equal(result.processed[0].ok, true);
  assert.equal(providerCalls.length, 1);
  assert.ok(providerCalls[0].includes("/repos/Rishiriya927/riri-ai-studio-/branches/riri-6.0-development"));
});

test("composes claimed-task consumer, Cloudflare DevOps adapter and durable result audit", async () => {
  const providerCalls = [];
  const env = {
    CLOUDFLARE_READ_TOKEN: "cloudflare-read-token-123",
    CLOUDFLARE_ACCOUNT_ID: "a".repeat(32),
    RIRI6_DB: {
      prepare(sql) { return { bind(...args) { return { sql, args }; } }; },
      async batch(statements) {
        assert.equal(statements.length, 4);
        assert.match(statements[0].sql, /UPDATE workflow_runs/);
        assert.match(statements[1].sql, /UPDATE agent_tasks.*project_id/s);
        assert.match(statements[2].sql, /INSERT INTO audit_logs.*SELECT.*WHERE EXISTS/s);
        assert.equal(statements[2].args[1], "verified-owner-1");
        assert.equal(statements[2].args[5], "riri-6");
        return statements.map(() => ({ success: true, meta: { changes: 1 } }));
      }
    }
  };
  const claims = [{
    ok: true,
    task: {
      taskId: "task-cf-123", workflowId: "workflow-cf-123", projectId: "riri-6",
      agentId: "cloudflare-ops", operationId: "read_worker_metadata",
      actionType: "read_repository", requiresApproval: false,
      objective: "Inspect preview Worker metadata", status: "running", claimToken: "claim-token-runtime", leaseExpiresAt: "2027-01-01T00:02:00.000Z", input: {}
    }
  }, null];
  const result = await consumeRiRiAgentTaskBatch({
    env, actorId: "verified-owner-1", projectId: "riri-6", batchSize: 2,
    claimNextTask: async () => claims.shift(),
    now: () => new Date("2026-12-25T00:00:00.000Z"),
    fetchImpl: async (url, options) => {
      providerCalls.push({ url: String(url), method: options?.method ?? "GET" });
      return response({ success: true, result: [{ id: "riri6-api-preview" }] });
    }
  });
  assert.equal(result.ok, true);
  assert.equal(result.processedCount, 1);
  assert.equal(result.processed[0].ok, true);
  assert.equal(providerCalls.length, 1);
  assert.equal(providerCalls[0].method, "GET");
  assert.ok(providerCalls[0].url.includes("/accounts/" + "a".repeat(32) + "/workers/scripts"));
});

test("Boss Agent runs independent GitHub and Cloudflare checks in parallel for authenticated RiRi project", async () => {
  const calls = [];
  const result = await runRiRiBossPlan({
    env: {
      GITHUB_READ_TOKEN: "github-read-token-123",
      CLOUDFLARE_READ_TOKEN: "cloudflare-read-token-123",
      CLOUDFLARE_ACCOUNT_ID: "a".repeat(32)
    },
    ownerId: "verified-owner-1",
    projectId: "riri-6",
    traceId: "boss-parallel-test",
    plan: {
      summary: "Parallel read-only infrastructure inspection",
      tasks: [
        { taskId: "github-check", agentId: "github-ops", operationId: "read_branch", objective: "Inspect RiRi branch" },
        { taskId: "cloudflare-check", agentId: "cloudflare-ops", operationId: "read_worker_metadata", objective: "Inspect preview Worker" }
      ]
    },
    fetchImpl: async (url, options) => {
      calls.push({ url: String(url), method: options?.method ?? "GET" });
      if (String(url).includes("api.github.com")) return response({ commit: { sha } });
      return response({ success: true, result: [{ id: "riri6-api-preview" }] });
    }
  });
  assert.equal(result.ok, true);
  assert.equal(result.completed, 2);
  assert.equal(calls.length, 2);
  assert.ok(calls.every(call => call.method === "GET"));
  assert.ok(calls.some(call => call.url.includes("/repos/Rishiriya927/riri-ai-studio-/branches/riri-6.0-development")));
  assert.ok(calls.some(call => call.url.includes("/accounts/" + "a".repeat(32) + "/workers/scripts")));
});

test("queue consumer admits the read-only Developer Agent and persists its result", async () => {
  const providerCalls = [];
  let claimed = false;
  const env = {
    GITHUB_READ_TOKEN: "github-read-token-123",
    RIRI6_DB: {
      prepare(sql) { return { bind(...args) { return { sql, args }; } }; },
      async batch(statements) {
        assert.equal(statements.length, 4);
        assert.match(statements[2].sql, /INSERT INTO audit_logs.*SELECT.*WHERE EXISTS/s);
        return statements.map(() => ({ success: true, meta: { changes: 1 } }));
      }
    }
  };
  const result = await consumeRiRiAgentTaskBatch({
    env, actorId: "verified-owner-1", projectId: "riri-6", batchSize: 1,
    claimNextTask: async () => {
      if (claimed) return null;
      claimed = true;
      return { ok: true, task: {
        taskId: "developer-task-1", workflowId: "developer-workflow-1",
        projectId: "riri-6", agentId: "developer", operationId: "inspect_repository",
        actionType: "read_repository", requiresApproval: false,
        objective: "Inspect the approved development branch", status: "running",
      claimToken: "claim-token-fixture",
      leaseExpiresAt: "2027-01-01T00:02:00.000Z",
        input: { objective: "Inspect current branch", files: [] }
      } };
    },
    now: () => new Date("2026-12-25T00:00:00.000Z"),
    fetchImpl: async (url, options) => {
      providerCalls.push({ url: String(url), method: options?.method ?? "GET" });
      return response({ commit: { sha } });
    }
  });
  assert.equal(result.ok, true);
  assert.equal(result.processedCount, 1);
  assert.equal(providerCalls.length, 1);
  assert.equal(providerCalls[0].method, "GET");
  assert.ok(providerCalls[0].url.includes("/repos/Rishiriya927/riri-ai-studio-/branches/riri-6.0-development"));
});

test("Boss Agent rejects missing owner or non-RiRi project before provider access", async () => {
  let calls = 0;
  const args = {
    env: { GITHUB_READ_TOKEN: "github-read-token-123" },
    plan: {
      summary: "Read-only inspection",
      tasks: [{ taskId: "github-check", agentId: "github-ops", operationId: "read_branch", objective: "Inspect branch" }]
    },
    fetchImpl: async () => { calls++; return response({ commit: { sha } }); }
  };
  const missingOwner = await runRiRiBossPlan({ ...args, projectId: "riri-6" });
  const wrongProject = await runRiRiBossPlan({ ...args, ownerId: "verified-owner-1", projectId: "banking-app" });
  assert.equal(missingOwner.error, "verified_owner_context_required");
  assert.equal(wrongProject.error, "project_runtime_not_registered");
  assert.equal(calls, 0);
});


test("Boss Agent executes dependent Developer then GitHub tasks in order", async () => {
  const calls = [];
  const result = await runRiRiBossPlan({
    env: { GITHUB_READ_TOKEN: "github-read-token-123" },
    ownerId: "verified-owner-1",
    projectId: "riri-6",
    traceId: "boss-dependent-test",
    inputByTaskId: { "developer-inspect": { objective: "Inspect the approved RiRi source", files: [] } },
    plan: {
      summary: "Sequential read-only developer and repository checks",
      tasks: [
        { taskId: "developer-inspect", agentId: "developer", operationId: "inspect_repository", objective: "Inspect the approved RiRi source" },
        { taskId: "github-verify", agentId: "github-ops", operationId: "read_branch", objective: "Verify the approved RiRi branch", dependsOn: ["developer-inspect"] }
      ]
    },
    fetchImpl: async (url, options) => {
      calls.push({ url: String(url), method: options?.method ?? "GET" });
      return response({ commit: { sha } });
    }
  });
  assert.equal(result.ok, true);
  assert.equal(result.completed, 2);
  assert.deepEqual(result.results.map(item => item.taskId), ["developer-inspect", "github-verify"]);
  assert.ok(result.results.every(item => item.status === "completed"));
  assert.equal(calls.length, 2);
  assert.ok(calls.every(call => call.method === "GET"));
  assert.match(calls[0].url, /branches\/riri-6\.0-development/);
  assert.match(calls[1].url, /branches\/riri-6\.0-development/);
});


test("claimed provider execution aborts and records a bounded timeout", async () => {
  let capturedSignal;
  const execute = createRiRiTaskExecutor(
    { GITHUB_READ_TOKEN: "github-read-token-123" },
    async (_url, options) => new Promise((_resolve, reject) => {
      capturedSignal = options.signal;
      options.signal.addEventListener("abort", () => reject(new Error("request aborted")), { once: true });
    }),
    { timeoutMs: 5 }
  );
  const result = await execute({
    taskId: "task-timeout", projectId: "riri-6", agentId: "github-ops",
    operationId: "read_branch", objective: "Read the approved branch", input: {}
  });
  assert.equal(result.status, "failed");
  assert.equal(result.blockedReason, "provider_timeout");
  assert.equal(result.summary, "Read-only provider operation exceeded its execution limit.");
  assert.equal(capturedSignal.aborted, true);
  assert.equal(JSON.stringify(result).includes("github-read-token-123"), false);
});

test("claimed provider execution rejects an invalid timeout configuration", () => {
  assert.throws(
    () => createRiRiTaskExecutor({}, async () => response({}), { timeoutMs: 0 }),
    /invalid provider timeout/
  );
});


test("Cloudflare provider execution receives and honors the bounded abort signal", async () => {
  let capturedSignal;
  const execute = createRiRiTaskExecutor(
    {
      CLOUDFLARE_READ_TOKEN: "cloudflare-read-token-123",
      CLOUDFLARE_ACCOUNT_ID: "a".repeat(32)
    },
    async (_url, options) => new Promise((_resolve, reject) => {
      capturedSignal = options.signal;
      options.signal.addEventListener("abort", () => reject(new Error("request aborted")), { once: true });
    }),
    { timeoutMs: 5 }
  );
  const result = await execute({
    taskId: "task-cloudflare-timeout", projectId: "riri-6", agentId: "cloudflare-ops",
    operationId: "read_worker_metadata", objective: "Read preview Worker metadata", input: {}
  });
  assert.equal(result.status, "failed");
  assert.equal(result.blockedReason, "provider_timeout");
  assert.equal(result.summary, "Read-only provider operation exceeded its execution limit.");
  assert.equal(capturedSignal.aborted, true);
  assert.equal(JSON.stringify(result).includes("cloudflare-read-token-123"), false);
});


test("Boss Agent queue task delegates to GitHub and Cloudflare specialists and persists consolidated evidence", async () => {
  const providerCalls = [];
  const env = {
    GITHUB_READ_TOKEN: "github-read-token-123",
    CLOUDFLARE_READ_TOKEN: "cloudflare-read-token-123",
    CLOUDFLARE_ACCOUNT_ID: "a".repeat(32),
    RIRI6_DB: {
      prepare(sql) { return { bind(...args) { return { sql, args }; } }; },
      async batch(statements) {
        assert.equal(statements.length, 4);
        assert.match(statements[2].sql, /INSERT INTO audit_logs.*SELECT.*WHERE EXISTS/s);
        assert.equal(statements[2].args[1], "verified-owner-1");
        assert.equal(statements[2].args[5], "riri-6");
        return statements.map(() => ({ success: true, meta: { changes: 1 } }));
      }
    }
  };
  let claimed = false;
  const result = await consumeRiRiAgentTaskBatch({
    env, actorId: "verified-owner-1", projectId: "riri-6", batchSize: 1,
    claimNextTask: async () => {
      if (claimed) return null;
      claimed = true;
      return { ok: true, task: {
        taskId: "boss-task-1", workflowId: "boss-workflow-1", projectId: "riri-6",
        agentId: "orchestrator", operationId: "plan_work", actionType: "internal",
        requiresApproval: false, objective: "Coordinate read-only infrastructure checks",
        status: "running", claimToken: "boss-claim-token",
        leaseExpiresAt: "2027-01-01T00:02:00.000Z",
        input: {
          goal: "Verify RiRi 6.0 infrastructure",
          plan: {
            summary: "Parallel specialist inspection",
            tasks: [
              { taskId: "github", agentId: "github-ops", operationId: "read_branch", objective: "Inspect the approved development branch" },
              { taskId: "cloudflare", agentId: "cloudflare-ops", operationId: "read_worker_metadata", objective: "Inspect preview Worker metadata" }
            ]
          }
        }
      } };
    },
    now: () => new Date("2026-12-25T00:00:00.000Z"),
    fetchImpl: async (url, options) => {
      providerCalls.push({ url: String(url), method: options?.method ?? "GET" });
      if (String(url).includes("api.github.com")) return response({ commit: { sha } });
      return response({ success: true, result: [{ id: "riri6-api-preview" }] });
    }
  });
  assert.equal(result.ok, true);
  assert.equal(result.processedCount, 1);
  assert.equal(result.processed[0].ok, true);
  assert.equal(providerCalls.length, 2);
  assert.ok(providerCalls.every(call => call.method === "GET"));
  assert.ok(providerCalls.some(call => call.url.includes("/branches/riri-6.0-development")));
  assert.ok(providerCalls.some(call => call.url.includes("/workers/scripts")));
});

test("Boss Agent rejects recursive or write-capable specialist plans before provider calls", async () => {
  let calls = 0;
  const result = await runRiRiBossPlan({
    env: { GITHUB_READ_TOKEN: "github-read-token-123" },
    ownerId: "verified-owner-1",
    projectId: "riri-6",
    plan: {
      summary: "Unsafe nested plan",
      tasks: [
        { taskId: "nested", agentId: "orchestrator", operationId: "plan_work", objective: "Recursively delegate" }
      ]
    },
    fetchImpl: async () => { calls++; return response({ commit: { sha } }); }
  });
  assert.equal(result.ok, false);
  assert.equal(result.error, "boss_plan_must_contain_only_readonly_specialists");
  assert.equal(calls, 0);
});


test("Developer Agent routes draft_patch to bounded draft adapter without repository writes", async () => {
  const calls = [];
  const patch = [
    "diff --git a/workers/preview/src/example.js b/workers/preview/src/example.js",
    "index 1111111..2222222 100644",
    "--- a/workers/preview/src/example.js",
    "+++ b/workers/preview/src/example.js",
    "@@ -1 +1 @@",
    "-export const value = 1;",
    "+export const value = 2;"
  ].join("\n");
  const adapters = createRiRiAgentAdapters({
    GITHUB_READ_TOKEN: "github-read-token-123",
    AI: { async run(model, input) {
      calls.push({ model, input });
      return { response: JSON.stringify({ summary: "Update the example value.", patch }) };
    } }
  });
  const result = await adapters.developer({
    operationId: "draft_patch",
    objective: "Update example value",
    input: { patchFiles: [{ path: "workers/preview/src/example.js", content: "export const value = 1;" }] },
    context: { projectId: "riri-6" }
  });
  assert.equal(calls.length, 1);
  assert.equal(result.status, "partial");
  assert.deepEqual(result.patchDraft.filesChanged, ["workers/preview/src/example.js"]);
  assert.equal(result.patchDraft.patch, patch);
  assert.equal(result.evidence[0].reference, "developer:patch-draft");
});

test("Developer Agent draft adapter blocks cross-project inference", async () => {
  let calls = 0;
  const adapters = createRiRiAgentAdapters({
    GITHUB_READ_TOKEN: "github-read-token-123",
    AI: { async run() { calls += 1; throw new Error("must_not_run"); } }
  });
  await assert.rejects(() => adapters.developer({
    operationId: "draft_patch",
    objective: "Cross-project draft",
    input: { patchFiles: [{ path: "workers/preview/src/example.js", content: "x" }] },
    context: { projectId: "banking-app" }
  }), /developer_project_scope_mismatch/);
  assert.equal(calls, 0);
});
