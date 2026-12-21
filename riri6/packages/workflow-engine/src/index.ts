import type { Agent, AgentResult, AgentTask, ApprovalRequest, WorkflowEvent } from "../../shared-types/src/index";
import { runAgent } from "../../agent-core/src/index";

export interface WorkflowHooks {
  onEvent?(event: WorkflowEvent): Promise<void> | void;
  requestApproval?(request: ApprovalRequest): Promise<boolean>;
}

export async function executeTask(
  task: AgentTask,
  agent: Agent,
  hooks: WorkflowHooks = {},
): Promise<AgentResult> {
  const emit = async (type: WorkflowEvent["type"], detail?: string) =>
    hooks.onEvent?.({ taskId: task.id, type, at: new Date().toISOString(), detail });

  await emit("started");
  try {
    const result = await runAgent(agent, { task, now: new Date().toISOString(), attempt: 1 });
    if (result.requiresApproval) {
      await emit("approval_required", "Agent marked this result as requiring owner approval.");
      return { ...result, status: "awaiting_approval" };
    }
    if (result.estimatedCostMinor !== undefined && task.budgetLimitMinor !== undefined &&
        result.estimatedCostMinor > task.budgetLimitMinor) {
      await emit("approval_required", "Estimated cost exceeds the task budget.");
      return { ...result, status: "awaiting_approval", requiresApproval: true };
    }
    await emit("completed");
    return { ...result, status: "succeeded" };
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unknown workflow error";
    await emit("failed", message);
    return {
      taskId: task.id, agentId: agent.id, status: "failed", outputType: "text",
      requiresApproval: false, errors: [message],
    };
  }
}
