// Server-owned operation permissions. Client task metadata is never an authority source.
// These selectors are deliberately narrow; write, deploy, migration, spending and
// external side-effect operations remain approval-required or unavailable.
const POLICIES = Object.freeze({
  orchestrator: Object.freeze({
    plan_work: Object.freeze({ actionType: "internal", requiresApproval: false })
  }),
  developer: Object.freeze({
    inspect_repository: Object.freeze({ actionType: "read_repository", requiresApproval: false }),
    draft_patch: Object.freeze({ actionType: "draft_patch", requiresApproval: true })
  }),
  backend: Object.freeze({
    inspect_backend: Object.freeze({ actionType: "read_repository", requiresApproval: false }),
    draft_api_change: Object.freeze({ actionType: "draft_patch", requiresApproval: true })
  }),
  database: Object.freeze({
    inspect_schema: Object.freeze({ actionType: "read_repository", requiresApproval: false }),
    draft_migration: Object.freeze({ actionType: "migration_draft", requiresApproval: true })
  }),
  qa: Object.freeze({
    prepare_test_plan: Object.freeze({ actionType: "read_repository", requiresApproval: false }),
    inspect_test_output: Object.freeze({ actionType: "read_repository", requiresApproval: false })
  }),
  security: Object.freeze({
    inspect_security: Object.freeze({ actionType: "read_repository", requiresApproval: false })
  }),
  research: Object.freeze({
    research_public_sources: Object.freeze({ actionType: "read_repository", requiresApproval: false })
  }),
  "github-ops": Object.freeze({
    read_branch: Object.freeze({ actionType: "read_repository", requiresApproval: false }),
    read_commit: Object.freeze({ actionType: "read_repository", requiresApproval: false }),
    read_workflow_runs: Object.freeze({ actionType: "read_repository", requiresApproval: false }),
    read_workflow_jobs: Object.freeze({ actionType: "read_repository", requiresApproval: false }),
    read_job_logs: Object.freeze({ actionType: "read_repository", requiresApproval: false })
  }),
  "cloudflare-ops": Object.freeze({
    read_worker_metadata: Object.freeze({ actionType: "read_repository", requiresApproval: false }),
    read_d1_metadata: Object.freeze({ actionType: "read_repository", requiresApproval: false }),
    read_deployment_status: Object.freeze({ actionType: "read_repository", requiresApproval: false }),
    read_logs: Object.freeze({ actionType: "read_repository", requiresApproval: false })
  })
});

export function trustedOperationPolicyForAgent(agentId, operationId) {
  if (typeof agentId !== "string" || typeof operationId !== "string") return null;
  const policy = POLICIES[agentId]?.[operationId];
  return policy ? Object.freeze({ agentId, operationId, actionType: policy.actionType, requiresApproval: policy.requiresApproval }) : null;
}

export function trustedOperationsForAgent(agentId) {
  const operations = POLICIES[agentId];
  if (!operations) return [];
  return Object.keys(operations);
}

export function trustedQueueOperationPoliciesForAgent(agentId) {
  const operations = POLICIES[agentId];
  if (!operations) return [];
  return Object.entries(operations)
    .filter(([, policy]) => ["read_repository", "internal"].includes(policy.actionType) && policy.requiresApproval === false)
    .map(([operationId, policy]) => Object.freeze({
      agentId,
      operationId,
      actionType: policy.actionType,
      requiresApproval: policy.requiresApproval
    }));
}
