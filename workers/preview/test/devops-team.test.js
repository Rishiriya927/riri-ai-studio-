import test from "node:test";
import assert from "node:assert/strict";
import { DEVOPS_TEAM, createChiefReport, createDevOpsCheckPlan, getDevOpsAgent, validateDevOpsAssignment } from "../src/agents/devops-team.js";

test("defines exactly three separated DevOps team roles", () => {
  assert.deepEqual(DEVOPS_TEAM.agents.map(agent => agent.id), ["github-ops", "cloudflare-ops", "chief-orchestrator"]);
  assert.equal(getDevOpsAgent("github-ops").allowedActions.includes("read_workflow_runs"), true);
  assert.equal(getDevOpsAgent("cloudflare-ops").allowedActions.includes("read_d1_metadata"), true);
});

test("creates a bounded read-only plan only for the protected development branch", () => {
  const result = createDevOpsCheckPlan({ repository: "Rishiriya927/riri-ai-studio-", branch: "riri-6.0-development", workflowRunId: 12345 });
  assert.equal(result.ok, true);
  assert.equal(result.plan.mode, "read_only");
  assert.equal(result.plan.assignments.length, 5);
  assert.equal(createDevOpsCheckPlan({ repository: "Rishiriya927/riri-ai-studio-", branch: "main" }).error, "invalid_team_scope");
});

test("rejects actions outside each agent's explicit allowlist", () => {
  assert.equal(validateDevOpsAssignment({ agentId: "github-ops", action: "deploy_worker", objective: "Deploy" }).error, "action_not_allowed");
  assert.equal(validateDevOpsAssignment({ agentId: "cloudflare-ops", action: "write_d1", objective: "Write data" }).error, "action_not_allowed");
  assert.equal(validateDevOpsAssignment({ agentId: "chief-orchestrator", action: "publish_owner_report", objective: "Report", requiresApproval: true }).error, "approval_required");
});

test("chief report combines only bounded evidence from both monitoring agents", () => {
  const result = createChiefReport({
    repository: "Rishiriya927/riri-ai-studio-",
    branch: "riri-6.0-development",
    generatedAt: "2026-12-22T12:00:00.000Z",
    github: { status: "completed", summary: "CI checked.", evidence: [{ reference: "workflow:123" }] },
    cloudflare: { status: "partial", summary: "Preview metadata available.", evidence: [{ reference: "worker:preview" }] }
  });
  assert.equal(result.ok, true);
  assert.equal(result.report.status, "partial");
  assert.equal(result.report.ownerApprovalRequired, true);
});

test("rejects malformed or oversized agent evidence", () => {
  const result = createChiefReport({
    repository: "Rishiriya927/riri-ai-studio-",
    branch: "riri-6.0-development",
    generatedAt: "2026-12-22T12:00:00.000Z",
    github: { status: "completed", summary: "ok", evidence: [{ reference: "x".repeat(501) }] },
    cloudflare: { status: "completed", summary: "ok", evidence: [] }
  });
  assert.equal(result.ok, false);
  assert.equal(result.error, "invalid_agent_evidence");
});

test("read-only plan includes latest development-branch commit inspection", () => {
  const result = createDevOpsCheckPlan({ repository: "Rishiriya927/riri-ai-studio-", branch: "riri-6.0-development" });
  assert.equal(result.ok, true);
  assert.equal(result.plan.assignments.some(item => item.agentId === "github-ops" && item.action === "read_commit"), true);
});
