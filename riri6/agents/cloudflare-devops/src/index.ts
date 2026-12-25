import type { Agent, AgentContext, AgentResult } from "../../../packages/shared-types/src/index";

const checks = [
  "Identify the project's isolated Cloudflare account resources and environment.",
  "Inspect Workers, Pages, D1, R2 bindings and deployment configuration.",
  "Validate configuration and run dry-run checks where available.",
  "Report runtime errors, deployment status and resource isolation evidence.",
  "Never read or reveal secret values.",
];

export const cloudflareDevopsAgent: Agent = {
  id: "cloudflare-devops",
  capabilities: ["cloudflare", "workers", "pages", "d1", "r2", "deploy", "devops", "infrastructure"],
  async execute(context: AgentContext): Promise<AgentResult> {
    if (!context.task.projectId?.trim()) {
      return { taskId: context.task.id, agentId: "cloudflare-devops", status: "failed", outputType: "json", requiresApproval: false, errors: ["A projectId is required to preserve project isolation."] };
    }
    const liveEvidence = context.providers ? await Promise.all(["cloudflare.workers","cloudflare.worker-deployments"].map((operation) => context.providers!.execute({ operation, input: { method: "GET" }, idempotencyKey: context.task.id + ":" + operation, maxCostMinor: 0, currency: "INR" }))) : null;
    return {
      taskId: context.task.id,
      agentId: "cloudflare-devops",
      status: "succeeded",
      outputType: "json",
      output: { projectId: context.task.projectId, mode: liveEvidence ? "live-read-only" : "plan-only", checks, liveEvidence, prohibitedWithoutApproval: ["deployment", "database writes or migrations", "secrets or permissions changes", "resource deletion"] },
      estimatedCostMinor: 0,
      currency: context.task.currency ?? "INR",
      requiresApproval: false,
    };
  },
};
