// RiRi 6.0 autonomous DevOps command team.
// This module defines the three-agent contract and safe, read-only first phase.
// Provider calls are injected by trusted runtime code; no credentials or side
// effects are handled here.
export const DEVOPS_TEAM = Object.freeze({
  version: "1.0.0",
  agents: Object.freeze([
    Object.freeze({
      id: "github-ops",
      name: "GitHub Operations Agent",
      responsibility: "Monitor the RiRi development branch, commits, pull requests and CI runs.",
      allowedActions: Object.freeze(["read_branch", "read_commit", "read_workflow_runs", "read_workflow_jobs", "read_job_logs"]),
      deniedActions: Object.freeze(["push_commit", "merge_pull_request", "change_branch_protection", "manage_secrets"])
    }),
    Object.freeze({
      id: "cloudflare-ops",
      name: "Cloudflare Operations Agent",
      responsibility: "Inspect preview Workers, D1 metadata and operational logs.",
      allowedActions: Object.freeze(["read_worker_metadata", "read_d1_metadata", "read_deployment_status", "read_logs"]),
      deniedActions: Object.freeze(["deploy_worker", "write_d1", "apply_migration", "change_secrets", "delete_resource"])
    }),
    Object.freeze({
      id: "chief-orchestrator",
      name: "Chief Orchestrator",
      responsibility: "Assign bounded checks, consolidate evidence and report to the owner.",
      allowedActions: Object.freeze(["assign_read_only_checks", "verify_evidence", "publish_owner_report"]),
      deniedActions: Object.freeze(["bypass_approval", "deploy", "merge", "write_database", "change_secrets"])
    })
  ])
});

const AGENT_BY_ID = new Map(DEVOPS_TEAM.agents.map(agent => [agent.id, agent]));
const SAFE_ACTIONS = new Set(DEVOPS_TEAM.agents.flatMap(agent => agent.allowedActions));
const MAX_EVIDENCE = 30;
const MAX_SUMMARY = 2000;

export function getDevOpsAgent(agentId) {
  const agent = AGENT_BY_ID.get(agentId);
  return agent ? { ...agent, allowedActions: [...agent.allowedActions], deniedActions: [...agent.deniedActions] } : null;
}

export function validateDevOpsAssignment(assignment) {
  if (!assignment || typeof assignment !== "object" || Array.isArray(assignment)) {
    return { ok: false, error: "invalid_assignment" };
  }
  const agent = AGENT_BY_ID.get(assignment.agentId);
  if (!agent) return { ok: false, error: "unknown_team_agent" };
  if (typeof assignment.action !== "string" || !agent.allowedActions.includes(assignment.action) || !SAFE_ACTIONS.has(assignment.action)) {
    return { ok: false, error: "action_not_allowed" };
  }
  if (typeof assignment.objective !== "string" || !assignment.objective.trim() || assignment.objective.length > 1000) {
    return { ok: false, error: "invalid_objective" };
  }
  if (assignment.requiresApproval === true) return { ok: false, error: "approval_required" };
  return { ok: true, value: { agentId: agent.id, action: assignment.action, objective: assignment.objective.trim(), mode: "read_only" } };
}

export function createDevOpsCheckPlan({ repository, branch, workflowRunId = null } = {}) {
  if (typeof repository !== "string" || !/^[A-Za-z0-9_.-]{1,100}\/[A-Za-z0-9_.-]{1,100}$/.test(repository) ||
      branch !== "riri-6.0-development" ||
      (workflowRunId !== null && (!Number.isSafeInteger(workflowRunId) || workflowRunId < 1))) {
    return { ok: false, error: "invalid_team_scope" };
  }
  const assignments = [
    { agentId: "github-ops", action: "read_branch", objective: "Inspect the approved RiRi 6.0 development branch." },
    { agentId: "github-ops", action: "read_commit", objective: "Inspect the latest commit on the approved development branch." },
    { agentId: "github-ops", action: "read_workflow_runs", objective: "Check recent CI runs and identify failures." },
    { agentId: "cloudflare-ops", action: "read_worker_metadata", objective: "Inspect preview Worker metadata without deploying." },
    { agentId: "cloudflare-ops", action: "read_deployment_status", objective: "Inspect preview Worker deployment metadata without deploying." },
    { agentId: "cloudflare-ops", action: "read_d1_metadata", objective: "Inspect staging D1 metadata without writing data." }
  ];
  if (workflowRunId !== null) assignments.push({
    agentId: "github-ops",
    action: "read_workflow_jobs",
    objective: "Inspect workflow run " + workflowRunId + " and its job outcomes."
  });
  const checked = assignments.map(validateDevOpsAssignment);
  if (checked.some(item => !item.ok)) return { ok: false, error: "unsafe_team_plan" };
  return {
    ok: true,
    plan: {
      teamVersion: DEVOPS_TEAM.version,
      repository,
      branch,
      mode: "read_only",
      ownerApprovalRequiredForWrites: true,
      assignments: checked.map(item => item.value)
    }
  };
}

export function createChiefReport({ repository, branch, github, cloudflare, generatedAt } = {}) {
  if (typeof repository !== "string" || branch !== "riri-6.0-development" ||
      typeof generatedAt !== "string" || !Number.isFinite(Date.parse(generatedAt))) {
    return { ok: false, error: "invalid_report_scope" };
  }
  const normalize = (name, result) => {
    if (!result || typeof result !== "object" || Array.isArray(result) ||
        !["completed", "partial", "unavailable", "failed"].includes(result.status) ||
        typeof result.summary !== "string" || result.summary.length > MAX_SUMMARY ||
        !Array.isArray(result.evidence) || result.evidence.length > MAX_EVIDENCE ||
        result.evidence.some(item => !item || typeof item.reference !== "string" || item.reference.length > 500)) {
      return { ok: false, error: "invalid_" + name + "_report" };
    }
    return { ok: true, value: { status: result.status, summary: result.summary, evidence: result.evidence.map(item => ({ reference: item.reference })) } };
  };
  const gh = normalize("github", github);
  const cf = normalize("cloudflare", cloudflare);
  if (!gh.ok || !cf.ok) return { ok: false, error: "invalid_agent_evidence" };
  const statuses = [gh.value.status, cf.value.status];
  const status = statuses.every(item => item === "completed") ? "completed" :
    statuses.some(item => item === "failed") ? "failed" : "partial";
  return {
    ok: true,
    report: {
      team: "RiRi Autonomous Command Team",
      version: DEVOPS_TEAM.version,
      repository,
      branch,
      status,
      generatedAt,
      agents: { github: gh.value, cloudflare: cf.value },
      ownerApprovalRequired: true,
      note: "This report summarizes read-only checks; it does not authorize deployments, merges, migrations or secret changes."
    }
  };
}

export function getDevOpsConfigurationReadiness(env = {}) {
  const checks = {
    githubReadToken: typeof env.GITHUB_READ_TOKEN === "string" && env.GITHUB_READ_TOKEN.length > 10,
    cloudflareReadToken: typeof env.CLOUDFLARE_READ_TOKEN === "string" && env.CLOUDFLARE_READ_TOKEN.length > 10,
    cloudflareAccountId: typeof env.CLOUDFLARE_ACCOUNT_ID === "string" && /^[a-f0-9]{32}$/i.test(env.CLOUDFLARE_ACCOUNT_ID),
    readOnlyCheckEnablement: env.DEVOPS_READONLY_CHECKS_ENABLED === "true",
    taskLeaseRecoveryEnabled: env.DEVOPS_AUTONOMY_ENABLED === "true"
  };
  const requiredForReadOnlyChecks = ["githubReadToken", "cloudflareReadToken", "cloudflareAccountId", "readOnlyCheckEnablement"];
  const missing = requiredForReadOnlyChecks.filter(name => checks[name] !== true);
  return { ready: missing.length === 0, checks, missing };
}
