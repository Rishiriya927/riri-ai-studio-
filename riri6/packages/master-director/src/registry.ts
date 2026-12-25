import { AgentRegistry } from "../../agent-core/src/index";
import { cloudflareDevopsAgent } from "../../../agents/cloudflare-devops/src/index";
import { githubDeveloperAgent } from "../../../agents/github-developer/src/index";
import { projectPlannerAgent } from "../../../agents/project-planner/src/index";

/** Shared, deterministic starter registry. Provider execution is deliberately not enabled here. */
export function createDefaultAgentRegistry(): AgentRegistry {
  const registry = new AgentRegistry();
  registry.register(projectPlannerAgent);
  registry.register(githubDeveloperAgent);
  registry.register(cloudflareDevopsAgent);
  return registry;
}
