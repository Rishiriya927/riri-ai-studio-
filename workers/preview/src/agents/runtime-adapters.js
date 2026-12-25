import { createGitHubDeveloperAdapter } from "./github-developer-adapter.js";

// Trusted runtime factory. Project identity is supplied by authenticated server
// context; the client cannot choose or override the workspace boundary.
export function createRiRiAgentAdapters(env, fetchImpl = fetch) {
  const inspectRepository = createGitHubDeveloperAdapter(env, fetchImpl);
  return {
    developer: inspectRepository
      ? async task => inspectRepository({
          input: task.input,
          context: task.context,
          signal: task.signal
        })
      : undefined
  };
}
