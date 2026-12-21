import { AgentRegistry } from "../../agent-core/src/index";
import { projectPlannerAgent } from "../../../agents/project-planner/src/index";

export function createDefaultAgentRegistry(): AgentRegistry {
  const registry = new AgentRegistry();
  registry.register(projectPlannerAgent);
  return registry;
}
