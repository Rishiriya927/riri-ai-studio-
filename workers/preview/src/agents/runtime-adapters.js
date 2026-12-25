import { createGitHubDeveloperAdapter } from "./github-developer-adapter.js";
import { createDevOpsTeamRuntime } from "./devops-team-runtime.js";

// Trusted runtime factory. Project identity comes from authenticated server
// context supplied separately to executeAgentAdapter, never from task input.
export function createRiRiAgentAdapters(env, fetchImpl = fetch) {
  const inspectRepository = createGitHubDeveloperAdapter(env, fetchImpl);
  const executeDevOpsAssignment = createDevOpsTeamRuntime(env, fetchImpl);
  const runDevOps = agentId => async task => executeDevOpsAssignment({
    assignment: {
      agentId,
      action: task.operationId,
      objective: task.objective
    },
    context: { projectId: task.context?.projectId },
    signal: task.signal
  });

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
