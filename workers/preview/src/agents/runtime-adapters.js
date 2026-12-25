import { createGitHubDeveloperAdapter } from "./github-developer-adapter.js";

// Trusted runtime factory. Project identity comes from authenticated server
// context supplied separately to executeAgentAdapter, never from task input.
export function createRiRiAgentAdapters(env, fetchImpl = fetch) {
  const inspectRepository = createGitHubDeveloperAdapter(env, fetchImpl);
  return {
    developer: inspectRepository
      ? async task => inspectRepository({
          input: task.input,
          context: { projectId: task.context?.projectId },
          signal: task.signal
        })
      : undefined
  };
}
