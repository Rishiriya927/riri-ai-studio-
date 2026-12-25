import { executeAgentAdapter } from "./agent-adapter-registry.js";
import { executeOrchestratorPlan } from "./orchestrator-executor.js";
import { validateOrchestratorPlan } from "./orchestrator-plan.js";

// Trusted server-side bridge from validated plans to registered agent adapters.
// Adapters are injected by Worker runtime code; plans cannot supply functions,
// provider credentials, or permission grants.
export async function runOrchestratorPlan({
  plan,
  adapters,
  context = {},
  timeoutMs = 10_000
} = {}) {
  const checked = validateOrchestratorPlan(plan);
  if (!checked.ok) {
    return { ok: false, status: 400, error: "invalid_orchestrator_plan", details: checked.errors };
  }
  if (!adapters || typeof adapters !== "object" || Array.isArray(adapters)) {
    return { ok: false, status: 503, error: "agent_adapters_not_configured" };
  }

  const result = await executeOrchestratorPlan({
    plan: checked.value,
    executeTask: async task => {
      const execution = await executeAgentAdapter({
        adapters,
        task: {
          projectId: context.projectId,
          agentId: task.agentId,
          operationId: task.operationId,
          objective: task.objective,
          input: context.inputByTaskId?.[task.taskId] ?? {},
          idempotencyKey: context.idempotencyKey
            ? context.idempotencyKey + ":" + task.taskId
            : "orchestrator:" + task.taskId
        },
        context: {
          ownerId: context.ownerId ?? null,
          projectId: context.projectId ?? null,
          traceId: context.traceId ?? null
        },
        timeoutMs
      });

      if (!execution.ok) {
        return {
          status: "failed",
          summary: "Agent execution did not complete: " + execution.error,
          evidence: [],
          blockedReason: execution.error
        };
      }
      return execution.result;
    }
  });

  return { ok: result.ok, status: result.ok ? 200 : 400, ...result };
}
