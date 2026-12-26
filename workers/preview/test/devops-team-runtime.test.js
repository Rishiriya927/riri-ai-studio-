import test from "node:test";
import assert from "node:assert/strict";
import { createDevOpsTeamRuntime } from "../src/agents/devops-team-runtime.js";

const ENV = {
  GITHUB_READ_TOKEN: "gh-read-token-example",
  CLOUDFLARE_READ_TOKEN: "cf-read-token-example",
  CLOUDFLARE_ACCOUNT_ID: "a".repeat(32)
};

test("dispatches a permitted Cloudflare metadata read inside RiRi project scope", async () => {
  const calls = [];
  const execute = createDevOpsTeamRuntime(ENV, async (url, options) => {
    calls.push({ url: String(url), method: options.method });
    return new Response(JSON.stringify({ success: true, result: [{ id: "riri6-api-preview" }] }), { status: 200 });
  });
  const result = await execute({
    context: { projectId: "riri-6" },
    assignment: {
      agentId: "cloudflare-ops",
      action: "read_worker_metadata",
      objective: "Inspect preview Worker metadata"
    }
  });
  assert.equal(result.status, "completed");
  assert.equal(calls.length, 1);
  assert.equal(calls[0].method, "GET");
});

test("blocks Banking App project before any provider request", async () => {
  let called = false;
  const execute = createDevOpsTeamRuntime(ENV, async () => {
    called = true;
    throw new Error("provider must not be called");
  });
  const result = await execute({
    context: { projectId: "banking-app" },
    assignment: {
      agentId: "cloudflare-ops",
      action: "read_worker_metadata",
      objective: "Inspect Worker metadata"
    }
  });
  assert.equal(result.status, "blocked");
  assert.equal(result.blockedReason, "project_scope_mismatch");
  assert.equal(called, false);
});

test("rejects write and deployment actions before provider access", async () => {
  let called = false;
  const execute = createDevOpsTeamRuntime(ENV, async () => {
    called = true;
    throw new Error("provider must not be called");
  });
  const result = await execute({
    context: { projectId: "riri-6" },
    assignment: {
      agentId: "cloudflare-ops",
      action: "deploy_worker",
      objective: "Deploy preview"
    }
  });
  assert.equal(result.status, "blocked");
  assert.equal(result.blockedReason, "action_not_allowed");
  assert.equal(called, false);
});

test("returns unavailable when read-only Cloudflare credentials are absent", async () => {
  const execute = createDevOpsTeamRuntime({});
  const result = await execute({
    context: { projectId: "riri-6" },
    assignment: {
      agentId: "cloudflare-ops",
      action: "read_worker_metadata",
      objective: "Inspect preview Worker metadata"
    }
  });
  assert.equal(result.status, "unavailable");
});


test("blocks every other project, including BankSaathi and RiRi 5.0, before provider access", async () => {
  const blockedProjectIds = [
    "banking-app",
    "bank-saathi",
    "banksaathi",
    "BankSaathi",
    "riri-5",
    "riri-5-production"
  ];
  let calls = 0;
  const execute = createDevOpsTeamRuntime(ENV, async () => {
    calls += 1;
    throw new Error("cross-project provider access must never happen");
  });

  for (const projectId of blockedProjectIds) {
    const result = await execute({
      context: { projectId },
      assignment: {
        agentId: "cloudflare-ops",
        action: "read_worker_metadata",
        objective: "Inspect project Worker metadata"
      }
    });
    assert.equal(result.status, "blocked", projectId);
    assert.equal(result.blockedReason, "project_scope_mismatch", projectId);
  }
  assert.equal(calls, 0);
});
