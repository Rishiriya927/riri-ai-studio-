import { createGitHubDeveloperAdapter } from "./github-developer-adapter.js";

// Trusted runtime factory. Project identity comes from the validated task,
// never from client-supplied adapter context.
export function createRiRiAgentAdapters(env, fetchImpl = fetch) {
  const inspectRepository = createGitHubDeveloperAdapter(env, fetchImpl);
  return {
    developer: inspectRepository
      ? async task => inspectRepository({
          input: task.input,
          context: { projectId: task.projectId },
          signal: task.signal
        })
      : undefined
  };
}
