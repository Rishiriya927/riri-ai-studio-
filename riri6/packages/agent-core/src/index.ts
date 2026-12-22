import type { Agent, AgentContext, AgentResult } from "../../shared-types/src/index";

export class AgentRegistry {
  private readonly agents = new Map<string, Agent>();

  register(agent: Agent): void {
    if (!agent.id.trim()) throw new Error("Agent id is required");
    if (this.agents.has(agent.id)) throw new Error(`Agent already registered: ${agent.id}`);
    this.agents.set(agent.id, agent);
  }

  get(id: string): Agent {
    const agent = this.agents.get(id);
    if (!agent) throw new Error(`Unknown agent: ${id}`);
    return agent;
  }

  list(): Array<Pick<Agent, "id" | "capabilities">> {
    return [...this.agents.values()].map(({ id, capabilities }) => ({ id, capabilities }));
  }
}

export async function runAgent(agent: Agent, context: AgentContext): Promise<AgentResult> {
  const result = await agent.execute(context);
  if (result.taskId !== context.task.id) throw new Error("Agent returned a mismatched task id");
  if (result.agentId !== agent.id) throw new Error("Agent returned a mismatched agent id");
  if (result.estimatedCostMinor !== undefined && result.estimatedCostMinor < 0) {
    throw new Error("Agent cost cannot be negative");
  }
  return result;
}
