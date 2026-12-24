import { getOwnerSession } from "../auth/owner-session.js";
import { readBoundedJsonRequest } from "../http/body.js";
import { enqueueAgentTask } from "./task-queue.js";
import { enqueueReadyPlanTasks } from "./orchestrator-queue.js";

const MAX_BODY_BYTES = 36 * 1024;
const SESSION_COOKIE = "__Host-riri6_session";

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
  const session = await getOwnerSession(env, request.headers.get("Cookie"), { cookieName: SESSION_COOKIE });
  if (!session || session.owner_id !== env.OWNER_ID || session.mfa_verified !== 1) return null;
  return session.owner_id;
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

  let ownerId;
  try {
    ownerId = await ownerFromRequest(request, env);
  } catch {
    return json({ ok: false, error: "authentication_unavailable" }, 503);
  }
  if (!ownerId) return json({ ok: false, error: "authentication_required" }, 401);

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
  if (body.projectId !== undefined && body.projectId !== null) {
    if (typeof body.projectId !== "string" || body.projectId.length > 128) {
      return json({ ok: false, error: "invalid_project_id" }, 400);
    }
    try {
      if (!(await authorizeProject(env, ownerId, body.projectId))) {
        return json({ ok: false, error: "project_not_found" }, 404);
      }
    } catch {
      return json({ ok: false, error: "project_access_unavailable" }, 503);
    }
  }

  const result = await enqueueReadyPlanTasks({
    plan: body.plan,
    projectId: body.projectId ?? null,
    inputByTaskId: body.inputByTaskId ?? {},
    idempotencyKey: await scopedIdempotencyKey(ownerId, body.idempotencyKey),
    enqueueTask: task => enqueueAgentTask(
      env,
      ownerId,
      { ...task, projectId: body.projectId ?? null },
      (actorId, projectId) => authorizeProject(env, actorId, projectId)
    )
  });
  return json({
    ok: result.ok,
    summary: result.summary,
    queued: result.queued,
    pending: result.pending,
    blocked: result.blocked,
    error: result.error,
    details: result.details
  }, result.status);
}
