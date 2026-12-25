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
