import { createGitHubDeveloperAdapter } from "./github-developer-adapter.js";
import { createDevOpsTeamRuntime } from "./devops-team-runtime.js";

// Trusted runtime factory. Project identity comes from authenticated server
// context supplied separately to executeAgentAdapter, never from task input.
export function createRiRiAgentAdapters(env, fetchImpl = fetch) {
  const inspectRepository = createGitHubDeveloperAdapter(env, fetchImpl);
  const executeDevOpsAssignment = createDevOpsTeamRuntime(env, fetchImpl);
  const runDevOps = agentId => async task => {
    const raw = await executeDevOpsAssignment({
      assignment: {
        agentId,
        action: task.operationId,
        objective: task.objective
      },
      context: { projectId: task.context?.projectId },
      signal: task.signal
    });
    const status = raw.status === "completed" ? "completed" :
      raw.status === "blocked" ? "blocked" :
      raw.status === "failed" ? "failed" : "partial";
    const evidence = (raw.evidence ?? []).slice(0, 20).map(item => ({
      kind: "source",
      reference: String(item.reference ?? "devops_evidence").replace(/[^a-zA-Z0-9_.:-]/g, "_").slice(0, 128)
    }));
    return {
      status,
      summary: String(raw.summary || "DevOps operation returned no summary.").slice(0, 1200),
      evidence,
      ...(status === "blocked" ? { blockedReason: raw.blockedReason || "devops_assignment_blocked" } : {}),
      ...(status === "failed" ? { blockedReason: raw.blockedReason || "devops_operation_failed" } : {})
    };
  };

  return {
    developer: inspectRepository
      ? async task => inspectRepository({
          input: task.input,
          context: { projectId: task.context?.projectId },
          signal: task.signal
        })
      : undefined,
    "github-ops": runDevOps("github-ops"),
    "cloudflare-ops": runDevOps("cloudflare-ops")
  };
}
