import { createGitHubDeveloperAdapter } from "./github-developer-adapter.js";
import { createDevOpsTeamRuntime } from "./devops-team-runtime.js";
import { trustedOperationPolicyForAgent } from "./operation-policy.js";
import { consumeClaimedTaskBatch } from "./task-queue-consumer.js";
import { runOrchestratorPlan } from "./orchestrator-runtime.js";
import { buildRiRiBossPlanWithModel } from "./boss-model-planner.js";
import { createDeveloperPatchDraft } from "./developer-patch-draft.js";

const BOSS_SPECIALIST_AGENT_IDS = new Set(["developer", "github-ops", "cloudflare-ops"]);

// Trusted runtime factory. Project and owner identity come from authenticated
// server context supplied separately to the executor, never from task input.
export function createRiRiAgentAdapters(env, fetchImpl = fetch) {
  const inspectRepository = createGitHubDeveloperAdapter(env, fetchImpl);
  const executeDevOpsAssignment = createDevOpsTeamRuntime(env, fetchImpl);
  const runDevOps = agentId => async task => {
    const raw = await executeDevOpsAssignment({
      assignment: { agentId, action: task.operationId, objective: task.objective },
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

  const specialists = {
    developer: inspectRepository
      ? async task => {
          if (task.operationId === "draft_patch") {
            const draft = await createDeveloperPatchDraft(env, {
              objective: task.objective,
              files: task.input?.patchFiles,
              context: { projectId: task.context?.projectId },
              signal: task.signal
            });
            return {
              status: "partial",
              summary: draft.summary,
              evidence: [{ kind: "artifact", reference: "developer:patch-draft" }],
              patchDraft: { patch: draft.patch, filesChanged: draft.filesChanged }
            };
          }
          return inspectRepository({
            input: task.input,
            context: { projectId: task.context?.projectId },
            signal: task.signal
          });
        }
      : undefined,
    "github-ops": runDevOps("github-ops"),
    "cloudflare-ops": runDevOps("cloudflare-ops")
  };

  const orchestrator = async task => {
    const ownerId = task.context?.ownerId;
    const projectId = task.context?.projectId;
    let plan = task.input?.plan;
    if (!plan) {
      const generated = await buildRiRiBossPlanWithModel({ goal: task.input?.goal, env, fetchImpl, signal: task.signal });
      if (!generated.ok) {
        return {
          status: "blocked",
          summary: "Boss Agent could not create a safe read-only plan for this goal.",
          evidence: [],
          blockedReason: generated.error
        };
      }
      plan = generated.plan;
    }
    const result = await runRiRiBossPlan({
      env, plan, ownerId, projectId,
      traceId: task.input?.traceId,
      inputByTaskId: task.input?.inputByTaskId ?? {},
      fetchImpl,
      adapters: specialists
    });
    if (!result.ok) {
      return {
        status: "failed",
        summary: "Boss Agent could not execute the validated specialist plan.",
        evidence: [],
        blockedReason: result.error || "boss_plan_failed"
      };
    }
    const items = result.results ?? [];
    const completed = items.filter(item => item.status === "completed");
    const blocked = items.filter(item => item.status === "blocked");
    const failed = items.filter(item => item.status === "failed");
    const evidence = completed.flatMap(item => item.result?.evidence ?? [])
      .slice(0, 20)
      .map((item, index) => ({
        kind: ["source", "test", "artifact", "log"].includes(item.kind) ? item.kind : "source",
        reference: String(item.reference ?? ("boss-task-" + index))
          .replace(/[^a-zA-Z0-9_.:-]/g, "_").slice(0, 128)
      }));
    const status = completed.length === items.length && items.length > 0 ? "completed" :
      completed.length > 0 ? "partial" :
      blocked.length > 0 ? "blocked" : "failed";
    return {
      status,
      summary: String(result.summary || "Boss Agent completed the specialist dispatch.").slice(0, 1200),
      evidence,
      ...(status === "failed" ? { blockedReason: "boss_specialist_execution_failed" } : {}),
      ...(status === "blocked" ? { blockedReason: "boss_specialist_tasks_blocked" } : {})
    };
  };

  return { orchestrator, ...specialists };
}

// Queue executor bridge: project and owner identity are supplied by the
// authenticated queue caller/claim path, never from client-controlled input.
export function createRiRiTaskExecutor(env, fetchImpl = fetch, {
  timeoutMs = 10_000,
  ownerId = null
} = {}) {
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
          context: { projectId: task.projectId, ownerId },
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

// Explicitly invoked queue-consumer composition. Callers must supply the
// authenticated actor; only the Boss and three read-only specialist agents
// are admitted to this queue.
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
  const executeAgent = createRiRiTaskExecutor(env, fetchImpl, {
    timeoutMs: adapterTimeoutMs,
    ownerId: actorId
  });
  return consumeClaimedTaskBatch({
    env, actorId, projectId, batchSize, now, claimNextTask, executeAgent,
    allowedAgentIds: ["orchestrator", "developer", "github-ops", "cloudflare-ops"]
  });
}

// Boss Agent accepts only a validated plan made of the three registered
// read-only specialist adapters. It cannot recursively invoke itself or
// dispatch write, deploy, migration, spending, or external-side-effect work.
export async function runRiRiBossPlan({
  env,
  plan,
  ownerId,
  projectId,
  traceId,
  inputByTaskId = {},
  timeoutMs = 10_000,
  fetchImpl = fetch,
  adapters: suppliedAdapters
}) {
  if (typeof ownerId !== "string" || !ownerId.trim() || ownerId.length > 128) {
    return { ok: false, status: 401, error: "verified_owner_context_required" };
  }
  if (projectId !== "riri-6") {
    return { ok: false, status: 403, error: "project_runtime_not_registered" };
  }
  if (!plan || !Array.isArray(plan.tasks) || plan.tasks.length < 1 || plan.tasks.length > 12 ||
      plan.tasks.some(task => {
        const policy = trustedOperationPolicyForAgent(task?.agentId, task?.operationId);
        return !BOSS_SPECIALIST_AGENT_IDS.has(task?.agentId) ||
          !policy || policy.actionType !== "read_repository" || policy.requiresApproval !== false;
      })) {
    return { ok: false, status: 400, error: "boss_plan_must_contain_only_readonly_specialists" };
  }
  const configured = suppliedAdapters ?? createRiRiAgentAdapters(env, fetchImpl);
  const specialists = {
    developer: configured.developer,
    "github-ops": configured["github-ops"],
    "cloudflare-ops": configured["cloudflare-ops"]
  };
  return runOrchestratorPlan({
    plan,
    adapters: specialists,
    timeoutMs,
    context: { ownerId, projectId, traceId: traceId ?? null, inputByTaskId }
  });
}
