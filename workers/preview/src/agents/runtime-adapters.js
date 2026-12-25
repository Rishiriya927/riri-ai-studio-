import { createGitHubDeveloperAdapter } from "./github-developer-adapter.js";
import { createDevOpsTeamRuntime } from "./devops-team-runtime.js";

// Trusted runtime factory. Project identity comes from authenticated server
// context supplied separately to executeAgentAdapter, never from task input.
export function createRiRiAgentAdapters(env, fetchImpl = fetch) {
  const inspectRepository = createGitHubDeveloperAdapter(env, fetchImpl);
  const executeDevOpsAssignment = createDevOpsTeamRuntime(env, fetchImpl);
  const runDevOps = agentId => async task => {
    const raw = await executeDevOpsAssignment({
      assignment: {
        agentId,
        action: task.operationId,
        objective: task.objective
      },
      context: { projectId: task.context?.projectId },
      signal: task.signal
    });
    const status = raw.status === "completed" ? "completed" :
      raw.status === "blocked" ? "blocked" :
      raw.status === "failed" ? "failed" : "partial";
    const evidence = (raw.evidence ?? []).slice(0, 20).map(item => ({
      kind: "source",
      reference: String(item.reference ?? "devops_evidence").replace(/[^a-zA-Z0-9_.:-]/g, "_").slice(0, 128)
    }));
    return {
      status,
      summary: String(raw.summary || "DevOps operation returned no summary.").slice(0, 1200),
      evidence,
      ...(status === "blocked" ? { blockedReason: raw.blockedReason || "devops_assignment_blocked" } : {}),
      ...(status === "failed" ? { blockedReason: raw.blockedReason || "devops_operation_failed" } : {})
    };
  };

  return {
    developer: inspectRepository
      ? async task => inspectRepository({
          input: task.input,
          context: { projectId: task.context?.projectId },
          signal: task.signal
        })
      : undefined,
    "github-ops": runDevOps("github-ops"),
    "cloudflare-ops": runDevOps("cloudflare-ops")
  };
}

// Queue executor bridge: task.projectId is populated only by the trusted claim
// store. Convert it into adapter context explicitly; never read it from input.
export function createRiRiTaskExecutor(env, fetchImpl = fetch, { timeoutMs = 10_000 } = {}) {
  const adapters = createRiRiAgentAdapters(env, fetchImpl);
  if (!Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 30_000) {
    throw new TypeError("invalid provider timeout");
  }
  return async task => {
    if (!task || typeof task !== "object" ||
        typeof task.projectId !== "string" || !task.projectId.trim() ||
        typeof task.agentId !== "string" || typeof task.operationId !== "string") {
      return {
        status: "blocked",
        summary: "Task is missing its trusted project or operation scope.",
        evidence: [],
        blockedReason: "invalid_task_scope"
      };
    }
    const adapter = adapters[task.agentId];
    if (typeof adapter !== "function") {
      return {
        status: "failed",
        summary: "No trusted runtime adapter is configured for this agent.",
        evidence: [],
        blockedReason: "adapter_not_configured"
      };
    }
    const controller = new AbortController();
    let timer;
    try {
      const timeout = new Promise((_, reject) => {
        timer = setTimeout(() => {
          controller.abort();
          reject(new Error("provider_timeout"));
        }, timeoutMs);
      });
      return await Promise.race([
        Promise.resolve().then(() => adapter({
          agentId: task.agentId,
          operationId: task.operationId,
          objective: task.objective,
          input: task.input ?? {},
          context: { projectId: task.projectId },
          signal: controller.signal
        })),
        timeout
      ]);
    } catch (error) {
      return {
        status: "failed",
        summary: controller.signal.aborted || error?.message === "provider_timeout"
          ? "Read-only provider operation exceeded its execution limit."
          : "Read-only provider operation failed.",
        evidence: [],
        blockedReason: controller.signal.aborted || error?.message === "provider_timeout" ? "provider_timeout" : "provider_failed"
      };
    } finally {
      if (timer !== undefined) clearTimeout(timer);
    }
  };
}

import { consumeClaimedTaskBatch } from "./task-queue-consumer.js";
import { runOrchestratorPlan } from "./orchestrator-runtime.js";

// Explicitly invoked queue-consumer composition. This does not schedule or
// expose execution from the Worker; callers must supply an authenticated actor.
export function consumeRiRiAgentTaskBatch({
  env,
  actorId,
  projectId,
  batchSize = 5,
  now = () => new Date(),
  claimNextTask,
  fetchImpl = fetch,
  adapterTimeoutMs = 10_000
}) {
  const executeAgent = createRiRiTaskExecutor(env, fetchImpl, { timeoutMs: adapterTimeoutMs });
  return consumeClaimedTaskBatch({
    env,
    actorId,
    projectId,
    batchSize,
    now,
    claimNextTask,
    executeAgent,
    allowedAgentIds: ["developer", "github-ops", "cloudflare-ops"]
  });
}


// Boss Agent composition for validated, bounded plans. Project scope is
// supplied by trusted caller context and is forwarded to every specialist.
// This helper does not expose a route, schedule work, or grant write access.
export async function runRiRiBossPlan({
  env,
  plan,
  ownerId,
  projectId,
  traceId,
  inputByTaskId = {},
  timeoutMs = 10_000,
  fetchImpl = fetch
}) {
  if (typeof ownerId !== "string" || !ownerId.trim() || ownerId.length > 128) {
    return { ok: false, status: 401, error: "verified_owner_context_required" };
  }
  if (projectId !== "riri-6") {
    return { ok: false, status: 403, error: "project_runtime_not_registered" };
  }
  const adapters = createRiRiAgentAdapters(env, fetchImpl);
  return runOrchestratorPlan({
    plan,
    adapters,
    timeoutMs,
    context: {
      ownerId: ownerId ?? null,
      projectId,
      traceId: traceId ?? null,
      inputByTaskId
    }
  });
}
