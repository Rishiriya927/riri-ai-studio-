import test from "node:test";
import assert from "node:assert/strict";
import { trustedOperationPolicyForAgent, trustedOperationsForAgent } from "../src/agents/operation-policy.js";

test("resolves only explicit server-owned agent operation pairs", () => {
  assert.deepEqual(trustedOperationPolicyForAgent("developer", "inspect_repository"), {
    agentId: "developer", operationId: "inspect_repository", actionType: "read_repository", requiresApproval: false
  });
  assert.deepEqual(trustedOperationPolicyForAgent("developer", "draft_patch"), {
    agentId: "developer", operationId: "draft_patch", actionType: "draft_patch", requiresApproval: true
  });
});

test("fails closed for missing, unknown, or cross-agent operations", () => {
  assert.equal(trustedOperationPolicyForAgent("developer", undefined), null);
  assert.equal(trustedOperationPolicyForAgent("developer", "deploy"), null);
  assert.equal(trustedOperationPolicyForAgent("qa", "draft_patch"), null);
  assert.equal(trustedOperationPolicyForAgent("unknown", "inspect_repository"), null);
});

test("does not expose mutable policy objects", () => {
  const policy = trustedOperationPolicyForAgent("database", "draft_migration");
  assert.equal(policy.requiresApproval, true);
  assert.equal(Object.isFrozen(policy), true);
  assert.deepEqual(trustedOperationsForAgent("database"), ["inspect_schema", "draft_migration"]);
  assert.deepEqual(trustedOperationsForAgent("unknown"), []);
});

test("write, deploy, migration-apply, spending, and publish selectors are not granted", () => {
  for (const [agent, operation] of [
    ["developer", "write_branch"], ["backend", "deploy"], ["database", "apply_migration"],
    ["research", "spend_credits"], ["orchestrator", "external_publish"]
  ]) assert.equal(trustedOperationPolicyForAgent(agent, operation), null);
});
