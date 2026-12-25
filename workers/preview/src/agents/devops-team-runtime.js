import { createDevOpsProviderAdapters } from "./devops-provider-adapters.js";
import { validateDevOpsAssignment } from "./devops-team.js";

const RIriProjectId = "riri-6";

// Separate, trusted server-side dispatcher for the existing DevOps team.
// It deliberately exposes only the read-only actions declared in devops-team.js.
export function createDevOpsTeamRuntime(env, fetchImpl = fetch) {
  const adapters = createDevOpsProviderAdapters(env, fetchImpl);

  return async function executeDevOpsAssignment({ assignment, context = {}, signal } = {}) {
    if (context.projectId !== RIriProjectId) {
      return { status: "blocked", summary: "Project scope mismatch.", evidence: [], blockedReason: "project_scope_mismatch" };
    }

    const checked = validateDevOpsAssignment(assignment);
    if (!checked.ok) {
      return { status: "blocked", summary: "DevOps assignment rejected by policy.", evidence: [], blockedReason: checked.error };
    }

    const adapter = adapters[checked.value.agentId];
    const operation = adapter?.[checked.value.action];
    if (typeof operation !== "function") {
      return { status: "unavailable", summary: "Read-only provider adapter is not configured for this action.", evidence: [] };
    }

    try {
      const result = await operation({ objective: checked.value.objective, signal });
      if (!result || !["completed", "partial", "unavailable", "failed"].includes(result.status) ||
          typeof result.summary !== "string" || !Array.isArray(result.evidence)) {
        return { status: "failed", summary: "Provider returned an invalid result.", evidence: [] };
      }
      return {
        status: result.status,
        summary: result.summary.slice(0, 2000),
        evidence: result.evidence.slice(0, 30).map(item => ({ reference: String(item.reference).slice(0, 500) }))
      };
    } catch {
      if (signal?.aborted) {
        return {
          status: "failed",
          summary: "Read-only provider operation exceeded its execution limit.",
          evidence: [],
          blockedReason: "provider_timeout"
        };
      }
      return { status: "failed", summary: "Read-only provider operation failed.", evidence: [], blockedReason: "provider_failed" };
    }
  };
}
