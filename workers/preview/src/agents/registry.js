// RiRi 6.0 first-party agent workforce catalog.
// These are scoped agent specifications, not claims of autonomous execution.
// Execution is enabled only after authenticated task dispatch and provider wiring.
export const AGENTS = Object.freeze([
  {
    id: "orchestrator",
    inputSchema: {"type":"object","properties":{"goal":{"type":"string","maxLength":4000},"plan":{"type":"object","required":["summary","tasks"],"additionalProperties":false,"properties":{"summary":{"type":"string","maxLength":2000},"tasks":{"type":"array","maxItems":12,"items":{"type":"object","required":["taskId","agentId","operationId","objective"],"additionalProperties":false,"properties":{"taskId":{"type":"string","maxLength":64},"agentId":{"type":"string","maxLength":32},"operationId":{"type":"string","maxLength":64},"objective":{"type":"string","maxLength":1200},"dependsOn":{"type":"array","maxItems":12,"items":{"type":"string","maxLength":64}}}}}}},"inputByTaskId":{"type":"object"},"traceId":{"type":"string","maxLength":128},"constraints":{"type":"array","items":{"type":"string","maxLength":500},"maxItems":20},"availableAgentIds":{"type":"array","items":{"type":"string","maxLength":32},"maxItems":3}},"required":["goal"],"additionalProperties":false},
    outputSchema: {"type":"object","properties":{"summary":{"type":"string"},"plan":{"type":"array","items":{"type":"object"}},"approvalRequired":{"type":"boolean"}},"required":["summary","plan","approvalRequired"],"additionalProperties":false},
    name: "Central Orchestrator",
    version: "0.1.0",
    status: "read_only_runtime_ready",
    description: "Validates bounded specialist plans, delegates only approved read-only tasks, and consolidates evidence-backed results.",
    capabilities: ["task_decomposition", "agent_routing", "dependency_planning", "result_synthesis"],
    permissionScope: "internal_only",
    requiresApprovalFor: ["external_side_effects", "production_changes", "secret_changes", "spending"]
  },
  {
    id: "developer",
    inputSchema: {"type":"object","properties":{"objective":{"type":"string","maxLength":4000},"files":{"type":"array","items":{"type":"string","maxLength":240},"maxItems":10},"patchFiles":{"type":"array","items":{"type":"object","required":["path","content"],"additionalProperties":false,"properties":{"path":{"type":"string","maxLength":220},"content":{"type":"string","maxLength":24000}}},"maxItems":8},"acceptanceCriteria":{"type":"array","items":{"type":"string","maxLength":500},"maxItems":20}},"required":["objective"],"additionalProperties":false},
    outputSchema: {"type":"object","properties":{"summary":{"type":"string"},"filesChanged":{"type":"array","items":{"type":"string"}},"tests":{"type":"array","items":{"type":"string"}},"requiresReview":{"type":"boolean"}},"required":["summary","filesChanged","tests","requiresReview"],"additionalProperties":false},
    name: "Developer Agent",
    version: "0.1.0",
    status: "specification_ready",
    description: "Inspects the approved development repository through the read-only GitHub adapter; bounded patch drafting is implemented as a draft-only capability; execution remains disabled pending approval-gated integration.",
    capabilities: ["repository_inspection"],
    permissionScope: "development_branch_only",
    requiresApprovalFor: ["merge", "deploy", "production_changes", "secret_changes"]
  },
  {
    id: "backend",
    inputSchema: {"type":"object","properties":{"objective":{"type":"string","maxLength":4000},"routes":{"type":"array","items":{"type":"string"},"maxItems":30},"constraints":{"type":"array","items":{"type":"string","maxLength":500},"maxItems":20}},"required":["objective"],"additionalProperties":false},
    outputSchema: {"type":"object","properties":{"summary":{"type":"string"},"apiChanges":{"type":"array","items":{"type":"string"}},"securityNotes":{"type":"array","items":{"type":"string"}},"tests":{"type":"array","items":{"type":"string"}},"requiresApproval":{"type":"boolean"}},"required":["summary","apiChanges","securityNotes","tests","requiresApproval"],"additionalProperties":false},
    name: "Backend & API Agent",
    version: "0.1.0",
    status: "specification_ready",
    description: "Designs and implements isolated Worker routes, request validation, provider adapters, and API contracts.",
    capabilities: ["worker_api_design", "request_validation", "provider_adapters", "api_contracts"],
    permissionScope: "preview_environment_only",
    requiresApprovalFor: ["deploy", "provider_spending", "secret_changes", "production_changes"]
  },
  {
    id: "database",
    inputSchema: {"type":"object","properties":{"objective":{"type":"string","maxLength":4000},"tables":{"type":"array","items":{"type":"string"},"maxItems":50},"readOnly":{"type":"boolean"}},"required":["objective"],"additionalProperties":false},
    outputSchema: {"type":"object","properties":{"summary":{"type":"string"},"schemaFindings":{"type":"array","items":{"type":"string"}},"migrationDrafts":{"type":"array","items":{"type":"string"}},"writesPerformed":{"type":"boolean"}},"required":["summary","schemaFindings","migrationDrafts","writesPerformed"],"additionalProperties":false},
    name: "Database Agent",
    version: "0.1.0",
    status: "specification_ready",
    description: "Inspects D1 schemas, maps data contracts, drafts additive migrations, and validates query plans.",
    capabilities: ["schema_inspection", "data_mapping", "migration_drafting", "query_review"],
    permissionScope: "read_only_until_migration_approval",
    requiresApprovalFor: ["migration_apply", "data_write", "data_delete"]
  },
  {
    id: "qa",
    inputSchema: {"type":"object","properties":{"changedFiles":{"type":"array","items":{"type":"string"},"maxItems":50},"testOutput":{"type":"string","maxLength":12000},"acceptanceCriteria":{"type":"array","items":{"type":"string","maxLength":500},"maxItems":20}},"additionalProperties":false},
    outputSchema: {"type":"object","properties":{"summary":{"type":"string"},"risks":{"type":"array","items":{"type":"string"},"maxItems":8},"checks":{"type":"array","items":{"type":"string"},"maxItems":10},"questions":{"type":"array","items":{"type":"string"},"maxItems":5},"execution":{"const":"analysis_only"},"testsExecuted":{"const":false}},"required":["summary","risks","checks","questions","execution","testsExecuted"],"additionalProperties":false},
    name: "QA & Testing Agent",
    version: "0.1.0",
    status: "specification_ready",
    description: "Analyzes supplied change context and test output, creates verifiable QA checklists, and reports risks without claiming to execute tests.",
    capabilities: ["test_planning", "unit_testing", "integration_testing", "regression_checks"],
    permissionScope: "preview_and_test_only",
    requiresApprovalFor: ["production_test", "destructive_test"]
  },
  {
    id: "security",
    inputSchema: {"type":"object","properties":{"objective":{"type":"string","maxLength":4000},"files":{"type":"array","items":{"type":"string"},"maxItems":30},"threatModel":{"type":"string","maxLength":4000}},"required":["objective"],"additionalProperties":false},
    outputSchema: {"type":"object","properties":{"summary":{"type":"string"},"findings":{"type":"array","items":{"type":"object"}},"severity":{"type":"string"},"approvalRequired":{"type":"boolean"}},"required":["summary","findings","severity","approvalRequired"],"additionalProperties":false},
    name: "Security Agent",
    version: "0.1.0",
    status: "specification_ready",
    description: "Reviews authentication, authorization, input validation, secret handling, audit trails, and threat models.",
    capabilities: ["threat_modeling", "auth_review", "permission_review", "secret_hygiene"],
    permissionScope: "read_only_review",
    requiresApprovalFor: ["security_policy_change", "credential_rotation", "production_changes"]
  },
  {
    id: "research",
    inputSchema: {"type":"object","properties":{"question":{"type":"string","maxLength":4000},"providers":{"type":"array","items":{"type":"string"},"maxItems":20},"budgetLimitMinor":{"type":"integer","minimum":0}},"required":["question"],"additionalProperties":false},
    outputSchema: {"type":"object","properties":{"summary":{"type":"string"},"sources":{"type":"array","items":{"type":"object"}},"recommendations":{"type":"array","items":{"type":"string"}},"estimatedCostMinor":{"type":"integer","minimum":0}},"required":["summary","sources","recommendations"],"additionalProperties":false},
    name: "Research & Integration Agent",
    version: "0.1.0",
    status: "specification_ready",
    description: "Compares AI providers and tools, checks documentation, and prepares evidence-backed integration recommendations.",
    capabilities: ["documentation_research", "provider_comparison", "integration_planning", "cost_estimation"],
    permissionScope: "research_only",
    requiresApprovalFor: ["account_connection", "provider_spending", "external_publish"]
  },
  {
    id: "github-ops",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    outputSchema: { type: "object", properties: { summary: { type: "string" }, evidence: { type: "array", items: { type: "object" } }, status: { type: "string" } }, required: ["summary", "evidence", "status"], additionalProperties: false },
    name: "GitHub Operations Agent",
    version: "1.0.0",
    status: "read_only_runtime_ready",
    description: "Performs bounded read-only checks of the approved RiRi development branch, commits and CI runs.",
    capabilities: ["read_branch", "read_commit", "read_workflow_runs", "read_workflow_jobs", "read_job_logs"],
    permissionScope: "riri_6_read_only",
    requiresApprovalFor: ["push_commit", "merge_pull_request", "change_branch_protection", "manage_secrets"]
  },
  {
    id: "cloudflare-ops",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    outputSchema: { type: "object", properties: { summary: { type: "string" }, evidence: { type: "array", items: { type: "object" } }, status: { type: "string" } }, required: ["summary", "evidence", "status"], additionalProperties: false },
    name: "Cloudflare Operations Agent",
    version: "1.0.0",
    status: "read_only_runtime_ready",
    description: "Inspects approved RiRi preview Worker, D1 metadata and deployment status without mutations.",
    capabilities: ["read_worker_metadata", "read_d1_metadata", "read_deployment_status", "read_logs"],
    permissionScope: "riri_6_read_only",
    requiresApprovalFor: ["deploy_worker", "write_d1", "apply_migration", "change_secrets", "delete_resource"]
  }
]);

export function publicAgentCatalog() {
  return AGENTS.map(({ id, name, version, status, description, capabilities, permissionScope, requiresApprovalFor }) => ({
    id, name, version, status, description, capabilities, permissionScope, requiresApprovalFor
  }));
}


/**
 * Reports operational readiness without exposing provider credentials.
 * "configured" means required bindings are present, not that a live call succeeded.
 */
export function publicAgentRuntimeStatus(env = {}) {
  const githubConfigured = typeof env.GITHUB_READ_TOKEN === "string" && env.GITHUB_READ_TOKEN.length > 10;
  const cloudflareConfigured =
    typeof env.CLOUDFLARE_READ_TOKEN === "string" && env.CLOUDFLARE_READ_TOKEN.length > 10 &&
    typeof env.CLOUDFLARE_ACCOUNT_ID === "string" && /^[a-f0-9]{32}$/i.test(env.CLOUDFLARE_ACCOUNT_ID);
  const ownerContextConfigured =
    typeof env.OWNER_ID === "string" && env.OWNER_ID.length > 0 &&
    typeof env.RIRI6_APP_ORIGIN === "string" && env.RIRI6_APP_ORIGIN.length > 0 &&
    Boolean(env.RIRI6_DB);
  const executionEnabled = env.AGENT_READONLY_EXECUTION_ENABLED === "true" && ownerContextConfigured;
  const scheduledChecksEnabled = env.DEVOPS_READONLY_CHECKS_ENABLED === "true";
  const taskLeaseRecoveryEnabled = env.DEVOPS_AUTONOMY_ENABLED === "true";
  const scheduledTaskExecutionEnabled = env.AGENT_SCHEDULED_EXECUTION_ENABLED === "true";
  return {
    execution: {
      enabled: executionEnabled,
      state: executionEnabled ? "enabled" : "disabled",
      ownerContextConfigured
    },
    scheduledChecks: {
      enabled: scheduledChecksEnabled,
      state: scheduledChecksEnabled ? "enabled" : "disabled"
    },
    scheduledTaskExecution: {
      enabled: scheduledTaskExecutionEnabled,
      state: scheduledTaskExecutionEnabled ? "enabled" : "disabled"
    },
    taskLeaseRecovery: {
      enabled: taskLeaseRecoveryEnabled,
      state: taskLeaseRecoveryEnabled ? "enabled" : "disabled"
    },
    providers: {
      github: { configured: githubConfigured, state: githubConfigured ? "configured" : "configuration_missing" },
      cloudflare: { configured: cloudflareConfigured, state: cloudflareConfigured ? "configured" : "configuration_missing" }
    },
    note: "Configuration readiness does not prove a live provider check has succeeded."
  };
}
