import type { AgentContext, AgentResult, AgentTask } from "../../shared-types/src/index";
import { AgentRegistry, runAgent } from "../../agent-core/src/index";

export interface AgentSelection {
  agentId: string;
  reason: string;
}

export class MasterDirector {
  constructor(private readonly registry: AgentRegistry, private readonly providers?: AgentContext["providers"]) {}

  selectAgent(task: AgentTask): AgentSelection {
    const objective = task.objective.toLowerCase();
    const agents = this.registry.list();
    const ranked = agents
      .map((agent) => ({
        agent,
        score: agent.capabilities.reduce((score, capability) =>
          score + (objective.includes(capability.toLowerCase()) ? 1 : 0), 0),
      }))
      .sort((a, b) => b.score - a.score || a.agent.id.localeCompare(b.agent.id));

    if (!ranked.length || ranked[0].score === 0) {
      throw new Error("No registered agent matches this task. Register a capable agent first.");
    }
    return { agentId: ranked[0].agent.id, reason: "Selected by capability keyword match." };
  }

  async dispatchTask(task: AgentTask, now: string, attempt = 1): Promise<AgentResult> {
    if (!task.id.trim() || !task.objective.trim() || !task.projectId?.trim()) {
      throw new Error("Task id, objective and projectId are required for isolated agent dispatch.");
    }
    if (!Number.isInteger(attempt) || attempt < 1) {
      throw new Error("Attempt must be a positive integer.");
    }
    const selection = this.selectAgent(task);
    const context: AgentContext = { task, now, attempt, providers: this.providers };
    return runAgent(this.registry.get(selection.agentId), context);
  }

  /**
   * Runs the three registered specialist agents against the same isolated task.
   * This is in-process coordination only; provider-side mutations remain disabled.
   */
  async coordinateAgents(task: AgentTask, now: string, attempt = 1): Promise<AgentResult[]> {
    if (!task.id.trim() || !task.objective.trim() || !task.projectId?.trim()) {
      throw new Error("Task id, objective and projectId are required for coordinated dispatch.");
    }
    if (!Number.isInteger(attempt) || attempt < 1) {
      throw new Error("Attempt must be a positive integer.");
    }
    const specialistIds = ["project-planner", "github-developer", "cloudflare-devops"];
    const context: AgentContext = { task, now, attempt, providers: this.providers };
    return Promise.all(specialistIds.map(async (agentId): Promise<AgentResult> => {
      try {
        const agent = this.registry.get(agentId);
        return await runAgent(agent, context);
      } catch (error) {
        return {
          taskId: task.id,
          agentId,
          status: "failed",
          outputType: "json",
          requiresApproval: true,
          errors: [error instanceof Error ? error.message : "Specialist execution failed."],
        };
      }
    }));
  }

  /**
   * Boss-level synthesis: coordinate all specialists, validate their identity and
   * task scope, then produce a deterministic evidence summary. Any failed or
   * missing specialist keeps the overall result in a blocked state.
   */
  async superviseTask(task: AgentTask, now: string, attempt = 1): Promise<{
    taskId: string;
    status: "succeeded" | "blocked";
    specialistResults: AgentResult[];
    summary: {
      expectedAgents: string[];
      completedAgents: string[];
      failedAgents: string[];
      requiresOwnerReview: boolean;
      providerMutationsEnabled: false;
    };
  }> {
    const expectedAgents = ["project-planner", "github-developer", "cloudflare-devops"];
    const specialistResults = await this.coordinateAgents(task, now, attempt);
    const completedAgents = specialistResults
      .filter((result) => result.status === "succeeded")
      .map((result) => result.agentId);
    const failedAgents = specialistResults
      .filter((result) => result.status !== "succeeded")
      .map((result) => result.agentId);
    const allExpectedPresent = expectedAgents.every((id) =>
      specialistResults.some((result) => result.agentId === id && result.taskId === task.id)
    );
    const status = allExpectedPresent && failedAgents.length === 0 ? "succeeded" : "blocked";
    return {
      taskId: task.id,
      status,
      specialistResults,
      summary: {
        expectedAgents,
        completedAgents,
        failedAgents: allExpectedPresent ? failedAgents : [...failedAgents, "missing-specialist-result"],
        requiresOwnerReview: true,
        providerMutationsEnabled: false,
      },
    };
  }
}
