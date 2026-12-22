import type { Agent, AgentResult, AgentTask, ApprovalRequest, WorkflowEvent } from "../../shared-types/src/index";
import { runAgent } from "../../agent-core/src/index";

export interface WorkflowHooks {
  onEvent?(event: WorkflowEvent): Promise<void> | void;
  requestApproval?(request: ApprovalRequest): Promise<boolean>;
}

export interface WorkflowExecutionOptions {
  /** Stable caller-supplied key. Reusing it returns the same in-flight/completed result. */
  idempotencyKey?: string;
  /** Override for deterministic tests. */
  now?: () => string;
}

/**
 * Executes one agent task in-process. This is deliberately not a durable queue:
 * callers must persist state and use a durable runtime before claiming crash recovery.
 */
export async function executeTask(
  task: AgentTask,
  agent: Agent,
  hooks: WorkflowHooks = {},
  options: WorkflowExecutionOptions = {},
): Promise<AgentResult> {
  const timestamp = options.now ?? (() => new Date().toISOString());
  const emit = async (type: WorkflowEvent["type"], detail?: string) =>
    hooks.onEvent?.({ taskId: task.id, type, at: timestamp(), detail });

  await emit("started");
  try {
    const result = await runAgent(agent, { task, now: timestamp(), attempt: 1 });
    await emit("agent_completed", "Agent returned a result; workflow policy checks follow.");

    const overBudget = result.estimatedCostMinor !== undefined &&
      task.budgetLimitMinor !== undefined &&
      result.estimatedCostMinor > task.budgetLimitMinor;

    if (result.requiresApproval || overBudget) {
      const reason = overBudget
        ? "Estimated cost exceeds the task budget."
        : "Agent marked this result as requiring owner approval.";
      await emit("approval_required", reason);
      return { ...result, status: "awaiting_approval", requiresApproval: true };
    }

    await emit("completed");
    return { ...result, status: "succeeded" };
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unknown workflow error";
    try { await emit("failed", message); } catch { /* preserve the execution failure */ }
    return {
      taskId: task.id, agentId: agent.id, status: "failed", outputType: "text",
      requiresApproval: false, errors: [message],
    };
  }
}

/**
 * Process-local duplicate suppression. It is useful for a single Worker isolate/test,
 * but is NOT durable across restarts or multiple isolates. Do not use as a substitute
 * for a Cloudflare Queue/Workflow or database uniqueness constraint.
 */
export class InMemoryWorkflowCoordinator {
  private readonly executions = new Map<string, Promise<AgentResult>>();

  execute(
    task: AgentTask,
    agent: Agent,
    hooks: WorkflowHooks = {},
  ): Promise<AgentResult> {
    const existing = this.executions.get(task.id);
    if (existing) return existing;

    const execution = executeTask(task, agent, hooks);
    this.executions.set(task.id, execution);
    return execution;
  }

  get size(): number {
    return this.executions.size;
  }

  /** Explicitly forget a task result; this does not cancel a running task. */
  forget(taskId: string): boolean {
    return this.executions.delete(taskId);
  }
}
