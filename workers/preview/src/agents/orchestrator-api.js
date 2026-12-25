import { authorizeOwnerRequest } from "../auth/permissions.js";
import { readBoundedJsonRequest } from "../http/body.js";
import { enqueueAgentTask } from "./task-queue.js";
import { enqueueReadyPlanTasks } from "./orchestrator-queue.js";
import { persistOrchestratorPlan, linkOrchestratorPlanTask, readOrchestratorPlanState } from "./orchestrator-plan-store.js";
import { resolveNextOrchestratorWave } from "./orchestrator-wave.js";

const MAX_BODY_BYTES = 36 * 1024;

function json(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store"
    }
  });
}

function allowedOrigin(request, env) {
  return request.headers.get("Origin") === env.RIRI6_APP_ORIGIN;
}

async function ownerFromRequest(request, env) {
  return authorizeOwnerRequest(request, env);
}

async function authorizeProject(env, ownerId, projectId) {
  const row = await env.RIRI6_DB.prepare(
    "SELECT 1 AS allowed FROM project_owners WHERE project_id=?1 AND owner_id=?2 AND role IN ('owner','editor') LIMIT 1"
  ).bind(projectId, ownerId).first();
  return row?.allowed === 1;
}

async function scopedIdempotencyKey(ownerId, clientKey) {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(ownerId + "\u0000" + clientKey)
  );
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
}

// Authenticated plan intake only: queues first-wave tasks; it never executes providers.
export async function handleOrchestratorApi(request, env) {
  if (!env?.RIRI6_DB || !env?.OWNER_ID || !env?.RIRI6_APP_ORIGIN) {
    return json({ ok: false, error: "service_unavailable" }, 503);
  }
  if (request.method !== "POST") return json({ ok: false, error: "method_not_allowed" }, 405);
  if (!allowedOrigin(request, env)) return json({ ok: false, error: "origin_not_allowed" }, 403);

  const authorization = await ownerFromRequest(request, env);
  if (!authorization.allowed) return json({ ok: false, error: authorization.reason }, authorization.status);
  const ownerId = authorization.principal.id;

  const body = await readBoundedJsonRequest(request, MAX_BODY_BYTES);
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return json({ ok: false, error: "invalid_json_request" }, 400);
  }
  const allowed = new Set(["plan", "projectId", "inputByTaskId", "idempotencyKey"]);
  if (Object.keys(body).some(key => !allowed.has(key))) {
    return json({ ok: false, error: "unknown_request_field" }, 400);
  }
  if (typeof body.idempotencyKey !== "string" || !body.idempotencyKey.trim() || body.idempotencyKey.length > 128) {
    return json({ ok: false, error: "invalid_idempotency_key" }, 400);
  }
  if (typeof body.projectId !== "string" || !body.projectId.trim() || body.projectId.length > 128) {
    return json({ ok: false, error: "invalid_project_id" }, 400);
  }
  {
    try {
      if (!(await authorizeProject(env, ownerId, body.projectId))) {
        return json({ ok: false, error: "project_not_found" }, 404);
      }
    } catch {
      return json({ ok: false, error: "project_access_unavailable" }, 503);
    }
  }

  const checkedPlanKey = await scopedIdempotencyKey(ownerId, body.idempotencyKey);
  const stored = await persistOrchestratorPlan(env, {
    ownerId,
    projectId: body.projectId,
    idempotencyKey: checkedPlanKey,
    plan: body.plan
  });
  if (!stored.ok) return json({ ok: false, error: stored.error }, stored.status);

  const result = await enqueueReadyPlanTasks({
    plan: body.plan,
    projectId: body.projectId,
    inputByTaskId: body.inputByTaskId ?? {},
    idempotencyKey: checkedPlanKey,
    enqueueTask: task => enqueueAgentTask(
      env,
      ownerId,
      { ...task, projectId: body.projectId },
      (actorId, projectId) => authorizeProject(env, actorId, projectId)
    )
  });

  // Queue IDs are linked after idempotent enqueue. If linking fails, the caller
  // may safely retry the same plan key: queue idempotency returns the same IDs.
  for (const queued of result.queued ?? []) {
    const linked = await linkOrchestratorPlanTask(env, {
      planId: stored.planId,
      planTaskId: queued.taskId,
      agentTaskId: queued.taskIdInQueue,
      workflowRunId: queued.workflowId
    });
    if (!linked.ok) {
      return json({
        ok: false,
        error: "orchestrator_plan_task_link_failed",
        planId: stored.planId,
        queued: result.queued,
        pending: result.pending,
        blocked: result.blocked
      }, linked.status);
    }
  }

  return json({
    ok: result.ok,
    planId: stored.planId,
    planState: stored.state,
    summary: result.summary,
    queued: result.queued,
    pending: result.pending,
    blocked: result.blocked,
    error: result.error,
    details: result.details
  }, result.status);
}


// Authenticated, owner/project-scoped dependency advancement.
// Queue idempotency keys are deterministic per plan task so concurrent retries
// converge on the same agent task instead of creating duplicate work.
export async function handleOrchestratorAdvanceApi(request, env, planId) {
  if (!env?.RIRI6_DB || !env?.OWNER_ID || !env?.RIRI6_APP_ORIGIN) {
    return json({ ok: false, error: "service_unavailable" }, 503);
  }
  if (request.method !== "POST") return json({ ok: false, error: "method_not_allowed" }, 405);
  if (!allowedOrigin(request, env)) return json({ ok: false, error: "origin_not_allowed" }, 403);
  const authorization = await ownerFromRequest(request, env);
  if (!authorization.allowed) return json({ ok: false, error: authorization.reason }, authorization.status);
  const ownerId = authorization.principal.id;
  const body = await readBoundedJsonRequest(request, MAX_BODY_BYTES);
  if (!body || typeof body !== "object" || Array.isArray(body) ||
      Object.keys(body).some(key => !["projectId", "inputByTaskId"].includes(key)) ||
      typeof body.projectId !== "string" || !body.projectId.trim() ||
      (body.inputByTaskId !== undefined && (!body.inputByTaskId || typeof body.inputByTaskId !== "object" || Array.isArray(body.inputByTaskId)))) {
    return json({ ok: false, error: "invalid_orchestrator_advance_request" }, 400);
  }
  try {
    if (!(await authorizeProject(env, ownerId, body.projectId))) {
      return json({ ok: false, error: "project_not_found" }, 404);
    }
  } catch {
    return json({ ok: false, error: "project_access_unavailable" }, 503);
  }

  const stored = await readOrchestratorPlanState(env, {
    planId, ownerId, projectId: body.projectId
  });
  if (!stored.ok) return json({ ok: false, error: stored.error }, stored.status);

  const results = stored.tasks.filter(task => task.result && ["succeeded", "failed", "cancelled", "running"].includes(task.state)).map(task => ({
    taskId: task.taskId,
    status: task.state === "running" ? task.result.status : task.state,
    result: task.result.result
  }));
  const wave = resolveNextOrchestratorWave({ plan: stored.plan, results });
  if (!wave.ok) return json({ ok: false, error: wave.error }, 409);
  if (!wave.ready.length) {
    return json({
      ok: true, planId, queued: [], pending: wave.pending, blocked: wave.blocked,
      message: "No dependency-ready tasks are available."
    }, 200);
  }

  const taskStateById = new Map(stored.tasks.map(task => [task.taskId, task.state]));
  // Already queued/running tasks are in-flight, not eligible for another enqueue.
  const storedTaskById = new Map(stored.tasks.map(task => [task.taskId, task]));
  // A running row without queue IDs is a recoverable claim: enqueueTask uses
  // the same persisted plan idempotency key, so retries converge on one queue row.
  const readyIds = new Set(wave.ready
    .filter(task => {
      const row = storedTaskById.get(task.taskId);
      return row?.state === "pending" ||
        (row?.state === "running" && !row.agentTaskId && !row.workflowId);
    })
    .map(task => task.taskId));
  if (readyIds.size === 0) {
    return json({ ok: true, planId, queued: [], pending: wave.pending, blocked: wave.blocked,
      message: "Tasks are already queued or running; no duplicate work was created." }, 200);
  }
  const readyPlan = {
    summary: stored.plan.summary,
    tasks: stored.plan.tasks.filter(task => readyIds.has(task.taskId)).map(task => ({
      ...task, dependsOn: []
    }))
  };
  // Atomically claim pending rows before queue insertion. If the worker
  // stops after this point, a retry can recover the unlinked running row using
  // the original persisted idempotency key.
  for (const taskId of readyIds) {
    const claim = await env.RIRI6_DB.prepare(
      "UPDATE orchestrator_plan_tasks SET state='running', updated_at=?1 WHERE plan_id=?2 AND plan_task_id=?3 AND state='pending' AND agent_task_id IS NULL AND workflow_run_id IS NULL"
    ).bind(new Date().toISOString(), planId, taskId).run();
    if ((claim?.meta?.changes ?? 0) > 1) {
      return json({ ok: false, error: "orchestrator_task_claim_conflict", planId }, 409);
    }
  }
  const result = await enqueueReadyPlanTasks({
    plan: readyPlan,
    projectId: body.projectId,
    inputByTaskId: body.inputByTaskId ?? {},
    idempotencyKey: stored.plan.idempotencyKey,
    enqueueTask: task => enqueueAgentTask(
      env, ownerId, task,
      (actorId, projectId) => authorizeProject(env, actorId, projectId)
    )
  });
  for (const queued of result.queued ?? []) {
    const linked = await linkOrchestratorPlanTask(env, {
      planId,
      planTaskId: queued.taskId,
      agentTaskId: queued.taskIdInQueue,
      workflowRunId: queued.workflowId
    });
    if (!linked.ok) return json({
      ok: false, error: "orchestrator_plan_task_link_failed", planId,
      queued: result.queued, pending: wave.pending, blocked: wave.blocked
    }, linked.status);
  }
  return json({
    ok: result.ok, planId, queued: result.queued,
    pending: wave.pending, blocked: wave.blocked, error: result.error
  }, result.status);
}
