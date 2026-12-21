import type { Agent, AgentContext, AgentResult } from "../../../packages/shared-types/src/index";

/**
 * A local, deterministic starter agent. It creates a structured project plan
 * from a task objective without calling a paid provider or publishing anything.
 */
export const projectPlannerAgent: Agent = {
  id: "project-planner",
  capabilities: ["plan", "project", "roadmap", "milestone", "workflow"],
  async execute(context: AgentContext): Promise<AgentResult> {
    const objective = context.task.objective.trim();
    if (!objective) {
      return {
        taskId: context.task.id,
        agentId: "project-planner",
        status: "failed",
        outputType: "text",
        requiresApproval: false,
        errors: ["A project objective is required."],
      };
    }

    const milestones = [
      { title: "Define scope", tasks: ["Confirm objective", "List deliverables", "Record constraints"] },
      { title: "Plan implementation", tasks: ["Break work into tasks", "Identify dependencies", "Set acceptance criteria"] },
      { title: "Build and verify", tasks: ["Implement in development", "Run checks", "Review results"] },
      { title: "Owner review", tasks: ["Present evidence", "Collect approval", "Schedule release only after approval"] },
    ];

    return {
      taskId: context.task.id,
      agentId: "project-planner",
      status: "succeeded",
      outputType: "json",
      output: {
        projectObjective: objective,
        projectId: context.task.projectId ?? null,
        milestones,
        guardrails: [
          "No paid service is started automatically.",
          "No external message is sent automatically.",
          "No public content is published automatically.",
          "Production deployment requires owner approval.",
        ],
        generatedAt: context.now,
      },
      qualityScore: 0.75,
      estimatedCostMinor: 0,
      currency: context.task.currency ?? "INR",
      requiresApproval: false,
    };
  },
};
