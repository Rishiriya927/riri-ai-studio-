import { authorizeOwnerRequest } from "../auth/permissions.js";
import { validateTaskRequest } from "./task-contract.js";
import { enqueueAgentTask } from "./task-queue.js";
import { readBoundedJsonRequest } from "../http/body.js";
import { validateTaskAuditRecord } from "./task-audit-read.js";

const MAX_BODY_BYTES = 36 * 1024;
const TASK_ID_PATTERN = /^[0-9a-f-]{36}$/i;

function allowedOrigin(request, env) {
  const origin = request.headers.get("Origin");
  return typeof origin === "string" && origin === env.RIRI6_APP_ORIGIN;
}

function json(body, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      ...extraHeaders
    }
  });
}


async function ownerFromRequest(request, env) {
  return authorizeOwnerRequest(request, env);
}

async function authorizeProject(env, ownerId, projectId) {
  // This table is introduced by migration 0003_project_owners.sql.
  const row = await env.RIRI6_DB.prepare(
    "SELECT 1 AS allowed FROM project_owners WHERE project_id=?1 AND owner_id=?2 AND role IN ('owner','editor') LIMIT 1"
  ).bind(projectId, ownerId).first();
  return row?.allowed === 1;
}

async function ownerScopedIdempotencyKey(ownerId, clientKey) {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(ownerId + "\u0000" + clientKey)
  );
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
}

async function submitTask(request, env, ownerId) {
  const body = await readBoundedJsonRequest(request, MAX_BODY_BYTES);
  if (!body) return json({ ok: false, error: "invalid_json_request" }, 400);
  const validation = validateTaskRequest(body);
  if (!validation.ok) return json({ ok: false, error: "invalid_task_request", details: validation.errors }, 400);

  const task = {
    ...validation.value,
    idempotencyKey: await ownerScopedIdempotencyKey(ownerId, validation.value.idempotencyKey)
  };

  try {
    const result = await enqueueAgentTask(
      env,
      ownerId,
      task,
      (actorId, projectId) => authorizeProject(env, actorId, projectId)
    );
    return json({
      ok: result.ok,
      taskId: result.taskId,
      workflowId: result.workflowId,
      state: result.state,
      approvalId: result.approvalId,
      approvalStatus: result.approvalStatus,
      approvalExpiresAt: result.expiresAt,
      requestFingerprint: result.requestFingerprint,
      deduplicated: result.deduplicated,
      error: result.error
    }, result.status);
  } catch {
    // Missing ownership migration or D1 faults must fail closed, not bypass authorization.
    return json({ ok: false, error: "task_queue_unavailable" }, 503);
  }
}

async function readTask(request, env, ownerId, taskId) {
  if (!TASK_ID_PATTERN.test(taskId)) return json({ ok: false, error: "invalid_task_id" }, 400);
  try {
    const row = await env.RIRI6_DB.prepare(
      "SELECT t.id, t.agent_id, t.objective, t.status, t.result_json, t.created_at, t.updated_at, w.id AS workflow_id, w.status AS workflow_status, w.error_code, w.result_json AS workflow_result_json, a.id AS approval_id, a.status AS approval_status, a.expires_at AS approval_expires_at FROM agent_tasks t JOIN workflow_runs w ON w.task_id=t.id LEFT JOIN approvals a ON a.task_id=t.id WHERE t.id=?1 AND EXISTS (SELECT 1 FROM audit_logs a WHERE a.target_type='agent_task' AND a.target_id=t.id AND a.actor_id=?2 AND a.action IN ('agent_task_queued','agent_task_approval_requested')) LIMIT 1"
    ).bind(taskId, ownerId).first();
    if (!row) return json({ ok: false, error: "task_not_found" }, 404);

    let result = null;
    const rawResult = row.result_json ?? row.workflow_result_json;
    if (typeof rawResult === "string") {
      try { result = JSON.parse(rawResult); } catch { result = null; }
    }
    return json({
      ok: true,
      task: {
        id: row.id,
        agentId: row.agent_id,
        objective: row.objective,
        status: row.status,
        workflowId: row.workflow_id,
        workflowStatus: row.workflow_status,
        approvalId: row.approval_id ?? null,
        approvalStatus: row.approval_status ?? null,
        approvalExpiresAt: row.approval_expires_at ?? null,
        errorCode: row.error_code,
        result,
        createdAt: row.created_at,
        updatedAt: row.updated_at
      }
    });
  } catch {
    return json({ ok: false, error: "task_status_unavailable" }, 503);
  }
}

async function readTaskAudit(request, env, ownerId, taskId) {
  if (!TASK_ID_PATTERN.test(taskId)) return json({ ok: false, error: "invalid_task_id" }, 400);
  try {
    const row = await env.RIRI6_DB.prepare(
      "SELECT id, actor_id, action, target_type, target_id, detail_json, created_at FROM audit_logs WHERE actor_id=?1 AND target_type='agent_task' AND target_id=?2 AND action='agent_task_result_persisted' ORDER BY created_at DESC LIMIT 1"
    ).bind(ownerId, taskId).first();
    if (!row) return json({ ok: false, error: "task_audit_not_found" }, 404);
    const checked = validateTaskAuditRecord(row, ownerId, taskId);
    if (!checked.ok) return json({ ok: false, error: "task_audit_unavailable" }, 503);
    return json({ ok: true, audit: checked.value });
  } catch {
    return json({ ok: false, error: "task_audit_unavailable" }, 503);
  }
}

// Authenticated owner-only task submission and status retrieval.
// This module does not execute agents or expose the internal dispatcher.
export async function handleAgentTaskApi(request, env) {
  if (!env?.RIRI6_DB || !env?.OWNER_ID || !env?.RIRI6_APP_ORIGIN) return json({ ok: false, error: "service_unavailable" }, 503);
  const url = new URL(request.url);
  const routeParts = url.pathname.split("/");
  const isTaskRead = routeParts[1] === "api" && routeParts[2] === "agents" &&
    routeParts[3] === "tasks" && routeParts.length === 5 && Boolean(routeParts[4]);
  const isTaskAuditRead = routeParts[1] === "api" && routeParts[2] === "agents" &&
    routeParts[3] === "tasks" && routeParts.length === 6 && Boolean(routeParts[4]) && routeParts[5] === "audit";
  const knownRoute = (url.pathname === "/api/agents/tasks" && request.method === "POST") ||
    (request.method === "GET" && (isTaskRead || isTaskAuditRead));
  if (!knownRoute) return json({ ok: false, error: "method_not_allowed" }, 405, {
    Allow: url.pathname === "/api/agents/tasks" ? "POST" : "GET"
  });
  const authorization = await ownerFromRequest(request, env);
  if (!authorization.allowed) return json({ ok: false, error: authorization.reason }, authorization.status);
  const ownerId = authorization.principal.id;
  if (url.pathname === "/api/agents/tasks" && request.method === "POST") {
    if (!allowedOrigin(request, env)) return json({ ok: false, error: "origin_not_allowed" }, 403);
    return submitTask(request, env, ownerId);
  }

  const match = url.pathname.match(/^\/api\/agents\/tasks\/([^/]+)$/);
  if (match && request.method === "GET") {
    return readTask(request, env, ownerId, match[1]);
  }

  const auditMatch = url.pathname.match(/^\/api\/agents\/tasks\/([^/]+)\/audit$/);
  if (auditMatch && request.method === "GET") {
    return readTaskAudit(request, env, ownerId, auditMatch[1]);
  }

  return json({ ok: false, error: "method_not_allowed" }, 405, {
    Allow: url.pathname === "/api/agents/tasks" ? "POST" : "GET"
  });
}
