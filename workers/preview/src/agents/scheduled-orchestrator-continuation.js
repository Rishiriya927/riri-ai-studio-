import { enqueueAgentTask } from "./task-queue.js";
import { enqueueReadyPlanTasks } from "./orchestrator-queue.js";
import { readOrchestratorPlanState, linkOrchestratorPlanTask } from "./orchestrator-plan-store.js";
import { resolveNextOrchestratorWave } from "./orchestrator-wave.js";
import { trustedOperationPolicyForAgent } from "./operation-policy.js";

const PROJECT_ID = "riri-6";
const MAX_PLANS_PER_TICK = 2;
const LEASE_MS = 2 * 60 * 1000;

export function buildOrchestratorWaveResults(tasks) {
  if (!Array.isArray(tasks)) return [];
  return tasks
    .filter(task => task.result && ["succeeded", "failed", "blocked", "partial", "cancelled", "running"].includes(task.state))
    .map(task => ({
      taskId: task.taskId,
      status: task.state === "running" ? task.result.status : task.state,
      result: task.result.result
    }));
}

export function isScheduledContinuationTaskClaimable(task, row, nowMs) {
  if (!task || !row || !Number.isFinite(nowMs)) return false;
  const policy = trustedOperationPolicyForAgent(task.agentId, task.operationId);
  if (!policy || policy.requiresApproval !== false || task.requiresApproval === true) return false;
  if (row.agentTaskId || row.workflowId) return false;
  if (row.state === "pending") return true;
  if (row.state !== "running" || !Number.isFinite(Date.parse(row.updatedAt))) return false;
  return Date.parse(row.updatedAt) <= nowMs - LEASE_MS;
}

export async function claimScheduledContinuationTask(db, { planId, taskId, task, observed, timestamp, nowMs }) {
  if (!db || !task || !observed || !Number.isFinite(nowMs) || !isScheduledContinuationTaskClaimable(task, observed, nowMs)) return { meta: { changes: 0 } };
  if (observed.state === "pending") {
    return db.prepare(
      "UPDATE orchestrator_plan_tasks SET state='running', updated_at=?1 WHERE plan_id=?2 AND plan_task_id=?3 AND state='pending' AND updated_at=?4 AND agent_task_id IS NULL AND workflow_run_id IS NULL"
    ).bind(timestamp, planId, taskId, observed.updatedAt).run();
  }
  return db.prepare(
    "UPDATE orchestrator_plan_tasks SET state='running', updated_at=?1 WHERE plan_id=?2 AND plan_task_id=?3 AND state='running' AND updated_at=?4 AND updated_at<=?5 AND agent_task_id IS NULL AND workflow_run_id IS NULL"
  ).bind(timestamp, planId, taskId, observed.updatedAt,
    new Date(nowMs - LEASE_MS).toISOString()).run();
}

async function ownerHasProject(db, ownerId) {
  const row = await db.prepare(
    "SELECT 1 AS allowed FROM project_owners WHERE project_id=?1 AND owner_id=?2 AND role='owner' LIMIT 1"
  ).bind(PROJECT_ID, ownerId).first();
  return row?.allowed === 1;
}

// Internal Cron continuation is a distinct capability, not an emulated browser
// session. It is disabled by default and constrained to the configured owner,
// the RiRi project, evidence-backed dependencies and non-approval operations.
export async function runScheduledOrchestratorContinuation(env, {
  now = () => new Date(),
  maxPlans = MAX_PLANS_PER_TICK,
  enqueueTask = enqueueAgentTask
} = {}) {
  if (env?.AGENT_PLAN_CONTINUATION_ENABLED !== "true") {
    return { ok: true, state: "disabled", reason: "plan_continuation_not_enabled", advanced: 0 };
  }
  if (env?.AGENT_SCHEDULED_EXECUTION_ENABLED !== "true" || env.AGENT_READONLY_EXECUTION_ENABLED !== "true") {
    return { ok: true, state: "disabled", reason: "scheduled_readonly_execution_required", advanced: 0 };
  }
  if (!env?.RIRI6_DB || typeof env.OWNER_ID !== "string" || !env.OWNER_ID.trim() ||
      !Number.isInteger(maxPlans) || maxPlans < 1 || maxPlans > MAX_PLANS_PER_TICK) {
    return { ok: false, state: "blocked", error: "continuation_configuration_invalid", advanced: 0 };
  }
  try {
    if (!(await ownerHasProject(env.RIRI6_DB, env.OWNER_ID))) {
      return { ok: false, state: "blocked", error: "continuation_owner_scope_required", advanced: 0 };
    }
    const rows = await env.RIRI6_DB.prepare(
      "SELECT id FROM orchestrator_plans WHERE owner_id=?1 AND project_id=?2 AND status IN ('queued','running') ORDER BY updated_at, id LIMIT ?3"
    ).bind(env.OWNER_ID, PROJECT_ID, maxPlans).all();
    if (!Array.isArray(rows?.results)) throw new Error("plan_scan_unavailable");
    let advanced = 0;
    let queuedCount = 0;
    let blockedCount = 0;
    for (const item of rows.results) {
      const stored = await readOrchestratorPlanState(env, {
        planId: item.id, ownerId: env.OWNER_ID, projectId: PROJECT_ID
      });
      if (!stored.ok) continue;
      const results = buildOrchestratorWaveResults(stored.tasks);
      const wave = resolveNextOrchestratorWave({ plan: stored.plan, results });
      if (!wave.ok) { blockedCount++; continue; }
      blockedCount += wave.blocked.length;
      const storedById = new Map(stored.tasks.map(task => [task.taskId, task]));
      const claimable = wave.ready.filter(task =>
        isScheduledContinuationTaskClaimable(task, storedById.get(task.taskId), now().getTime()));
      if (!claimable.length) continue;
      const timestamp = now().toISOString();
      const ready = [];
      let claimConflict = false;
      for (const task of claimable) {
        const observed = storedById.get(task.taskId);
        const claim = await claimScheduledContinuationTask(env.RIRI6_DB, {
          planId: item.id, taskId: task.taskId, task, observed, timestamp, nowMs: now().getTime()
        });
        if ((claim?.meta?.changes ?? 0) !== 1) { claimConflict = true; break; }
        ready.push(task);
      }
      if (claimConflict) continue;
      const nextPlan = { summary: stored.plan.summary, tasks: ready.map(task => ({ ...task, dependsOn: [] })) };
      const queued = await enqueueReadyPlanTasks({
        plan: nextPlan,
        projectId: PROJECT_ID,
        inputByTaskId: Object.fromEntries(stored.tasks.map(task => [task.taskId, task.input ?? {}])),
        idempotencyKey: stored.plan.idempotencyKey,
        enqueueTask: task => enqueueTask(env, env.OWNER_ID, { ...task, projectId: PROJECT_ID },
          async (actorId, projectId) => actorId === env.OWNER_ID && projectId === PROJECT_ID &&
            await ownerHasProject(env.RIRI6_DB, actorId))
      });
      for (const task of queued.queued ?? []) {
        const linked = await linkOrchestratorPlanTask(env, {
          planId: item.id, planTaskId: task.taskId,
          agentTaskId: task.taskIdInQueue, workflowRunId: task.workflowId,
          linkedAt: now().toISOString()
        });
        if (linked.ok) queuedCount++;
      }
      if (queued.ok) advanced++;
    }
    return { ok: true, state: "completed", advanced, queuedCount, blockedCount };
  } catch {
    return { ok: false, state: "failed", error: "scheduled_orchestrator_continuation_failed", advanced: 0 };
  }
}
