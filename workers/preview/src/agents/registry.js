// RiRi 6.0 first-party agent workforce catalog.
// These are scoped agent specifications, not claims of autonomous execution.
// Execution is enabled only after authenticated task dispatch and provider wiring.
export const AGENTS = Object.freeze([
  {
    id: "orchestrator",
    name: "Central Orchestrator",
    version: "0.1.0",
    status: "specification_ready",
    description: "Breaks approved goals into bounded tasks, assigns specialist agents, and consolidates evidence-backed results.",
    capabilities: ["task_decomposition", "agent_routing", "dependency_planning", "result_synthesis"],
    permissionScope: "internal_only",
    requiresApprovalFor: ["external_side_effects", "production_changes", "secret_changes", "spending"]
  },
  {
    id: "developer",
    name: "Developer Agent",
    version: "0.1.0",
    status: "specification_ready",
    description: "Inspects and proposes code changes, implements scoped features, and prepares pull-request-ready patches.",
    capabilities: ["repository_inspection", "code_generation", "refactoring", "static_review"],
    permissionScope: "development_branch_only",
    requiresApprovalFor: ["merge", "deploy", "production_changes", "secret_changes"]
  },
  {
    id: "backend",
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
    name: "QA & Testing Agent",
    version: "0.1.0",
    status: "specification_ready",
    description: "Creates test plans, runs automated checks, reproduces defects, and reports verifiable outcomes.",
    capabilities: ["test_planning", "unit_testing", "integration_testing", "regression_checks"],
    permissionScope: "preview_and_test_only",
    requiresApprovalFor: ["production_test", "destructive_test"]
  },
  {
    id: "security",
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
    name: "Research & Integration Agent",
    version: "0.1.0",
    status: "specification_ready",
    description: "Compares AI providers and tools, checks documentation, and prepares evidence-backed integration recommendations.",
    capabilities: ["documentation_research", "provider_comparison", "integration_planning", "cost_estimation"],
    permissionScope: "research_only",
    requiresApprovalFor: ["account_connection", "provider_spending", "external_publish"]
  }
]);

export function publicAgentCatalog() {
  return AGENTS.map(({ id, name, version, status, description, capabilities, permissionScope, requiresApprovalFor }) => ({
    id, name, version, status, description, capabilities, permissionScope, requiresApprovalFor
  }));
}
