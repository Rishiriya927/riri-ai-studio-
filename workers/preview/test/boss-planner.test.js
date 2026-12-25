import test from "node:test";
import assert from "node:assert/strict";
import { buildRiRiBossPlan } from "../src/agents/boss-planner.js";

test("builds a bounded GitHub read-only plan from a natural-language goal", () => {
  const result = buildRiRiBossPlan("Please inspect the GitHub repository and recent CI workflow results.");
  assert.equal(result.ok, true);
  assert.deepEqual(result.plan.tasks.map(task => task.operationId), ["read_branch", "read_workflow_runs", "inspect_repository"]);
  assert.ok(result.plan.tasks.every(task => task.agentId !== "orchestrator"));
});

test("routes Cloudflare and staging D1 goals only to read-only metadata operations", () => {
  const result = buildRiRiBossPlan("Check Cloudflare Worker and staging D1 metadata.");
  assert.equal(result.ok, true);
  assert.deepEqual(result.plan.tasks.map(task => task.operationId), ["read_worker_metadata", "read_d1_metadata"]);
  assert.ok(result.plan.tasks.every(task => task.agentId === "cloudflare-ops"));
});

test("routes security review goals to repository inspection without privileged operations", () => {
  const result = buildRiRiBossPlan("Review authentication, session and CSRF security.");
  assert.equal(result.ok, true);
  assert.deepEqual(result.plan.tasks.map(task => task.operationId), ["read_branch", "read_workflow_runs", "inspect_repository"]);
});

test("rejects high-impact intent instead of generating an executable plan", () => {
  for (const goal of ["Deploy the Worker", "Merge the pull request", "Apply the database migration", "Change production secrets"]) {
    const result = buildRiRiBossPlan(goal);
    assert.equal(result.ok, false, goal);
    assert.equal(result.error, "owner_approval_required_for_high_impact_goal");
  }
});

test("rejects empty, non-string and oversized goals", () => {
  assert.equal(buildRiRiBossPlan("").error, "invalid_goal");
  assert.equal(buildRiRiBossPlan(null).error, "invalid_goal");
  assert.equal(buildRiRiBossPlan("x".repeat(4001)).error, "invalid_goal");
});

test("never emits an operation outside the trusted read-only policy", () => {
  const result = buildRiRiBossPlan("Inspect GitHub CI and Cloudflare D1 staging metadata.");
  assert.equal(result.ok, true);
  assert.deepEqual(result.plan.tasks.map(task => [task.agentId, task.operationId]), [
    ["github-ops", "read_branch"],
    ["github-ops", "read_workflow_runs"],
    ["developer", "inspect_repository"],
    ["cloudflare-ops", "read_worker_metadata"],
    ["cloudflare-ops", "read_d1_metadata"]
  ]);
});
