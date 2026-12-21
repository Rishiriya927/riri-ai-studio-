import type { AgentTask } from "../../shared-types/src/index";
import { AgentRegistry } from "../../agent-core/src/index";

export interface AgentSelection {
  agentId: string;
  reason: string;
}

export class MasterDirector {
  constructor(private readonly registry: AgentRegistry) {}

  selectAgent(task: AgentTask): AgentSelection {
    const objective = task.objective.toLowerCase();
    const agents = this.registry.list();
    const ranked = agents
      .map((agent) => ({
        agent,
        score: agent.capabilities.reduce((score, capability) =>
          score + (objective.includes(capability.toLowerCase()) ? 1 : 0), 0),
      }))
      .sort((a, b) => b.score - a.score);

    if (!ranked.length || ranked[0].score === 0) {
      throw new Error("No registered agent matches this task. Register a capable agent first.");
    }
    return { agentId: ranked[0].agent.id, reason: "Selected by capability keyword match." };
  }
}
