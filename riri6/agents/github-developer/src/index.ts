import type { Agent, AgentContext, AgentResult } from "../../../packages/shared-types/src/index";

const checks = [
  "Inspect the requested project's repository and exact target branch.",
  "Review recent commits, pull requests, workflow runs and job logs.",
  "Implement only scoped development-branch changes.",
  "Run typecheck, validation, unit and relevant integration tests.",
  "Return commit SHA, changed files, test evidence and unresolved risks.",
];

export const githubDeveloperAgent: Agent = {
  id: "github-developer",
  capabilities: ["github", "repository", "code", "bug", "test", "ci", "pull-request", "developer"],
  async execute(context: AgentContext): Promise<AgentResult> {
    if (!context.task.projectId?.trim()) {
      return { taskId: context.task.id, agentId: "github-developer", status: "failed", outputType: "json", requiresApproval: false, errors: ["A projectId is required to preserve project isolation."] };
    }
    const operations = ["github.repo", "github.branch", "github.recent-commits", "github.pull-requests", "github.workflow-runs"];
    const liveEvidence = context.providers
      ? await Promise.all(operations.map((operation) => context.providers!.execute({
          operation,
          input: { method: "GET" },
          idempotencyKey: context.task.id + ":" + operation,
          maxCostMinor: 0,
          currency: "INR",
        })))
      : null;
    const failedOperations = liveEvidence
      ? liveEvidence.flatMap((result, index) => result.status === "succeeded" ? [] : [operations[index]])
      : [];
    if (failedOperations.length) {
      return {
        taskId: context.task.id,
        agentId: "github-developer",
        status: "failed",
        outputType: "json",
        output: { projectId: context.task.projectId, mode: "live-read-only", failedOperations },
        estimatedCostMinor: 0,
        currency: context.task.currency ?? "INR",
        requiresApproval: true,
        errors: ["One or more GitHub read-only provider operations failed."],
      };
    }
    return {
      taskId: context.task.id,
      agentId: "github-developer",
      status: "succeeded",
      outputType: "json",
      output: { projectId: context.task.projectId, mode: liveEvidence ? "live-read-only" : "plan-only", checks, liveEvidence, prohibitedWithoutApproval: ["merge", "production deployment", "secrets or permissions changes", "destructive operations"] },
      estimatedCostMinor: 0,
      currency: context.task.currency ?? "INR",
      requiresApproval: false,
    };
  },
};
