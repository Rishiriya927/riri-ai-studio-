import { authorizeOwnerRequest } from "../auth/permissions.js";
import { readBoundedJsonRequest } from "../http/body.js";
import { decideApproval } from "./approval-execution-gate.js";
import { requestPatchApproval } from "./patch-approval-binding.js";

const MAX_BODY_BYTES = 16 * 1024;
const APPROVAL_ID = /^[0-9a-f-]{36}$/i;
const APPROVAL_STATES = new Set(["pending", "approved", "rejected", "expired"]);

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

async function listApprovals(request, env) {
  const url = new URL(request.url);
  const status = url.searchParams.get("status") ?? "pending";
  const rawLimit = url.searchParams.get("limit") ?? "25";
  const limit = Number(rawLimit);
  if (!APPROVAL_STATES.has(status) || !/^(?:[1-9]|[1-4][0-9]|50)$/.test(rawLimit) || !Number.isInteger(limit)) {
    return json({ ok: false, error: "invalid_approval_list_filter" }, 400);
  }
  try {
    const result = await env.RIRI6_DB.prepare(
      "SELECT id, task_id, action_kind, reason, status, requested_at, decided_at, decided_by, action_type, title, details, target_id, request_fingerprint, expires_at, budget_limit_minor, budget_currency FROM approvals WHERE status=?1 ORDER BY requested_at DESC, id LIMIT ?2"
    ).bind(status, limit).all();
    const approvals = (result?.results ?? []).map(row => {
      let action = null;
      if (typeof row.details === "string") {
        try { action = JSON.parse(row.details); } catch { action = null; }
      }
      return {
        id: row.id,
        taskId: row.task_id ?? null,
        actionType: row.action_type ?? row.action_kind,
        title: row.title ?? "Approval request",
        reason: row.reason,
        status: row.status,
        requestedAt: row.requested_at,
        decidedAt: row.decided_at ?? null,
        decidedBy: row.decided_by ?? null,
        targetId: row.target_id ?? null,
        requestFingerprint: row.request_fingerprint ?? null,
        expiresAt: row.expires_at ?? null,
        budgetLimitMinor: row.budget_limit_minor ?? null,
        budgetCurrency: row.budget_currency ?? null,
        action
      };
    });
    return json({ ok: true, status, approvals });
  } catch {
    return json({ ok: false, error: "approval_list_unavailable" }, 503);
  }
}

export async function handleApprovalApi(request, env) {
  if (!env?.RIRI6_DB || typeof env.OWNER_ID !== "string" || !env.OWNER_ID.trim()) {
    return json({ ok: false, error: "service_unavailable" }, 503);
  }
  const url = new URL(request.url);
  if (url.pathname === "/api/approvals" && request.method === "GET") {
    const authorization = await authorizeOwnerRequest(request, env);
    if (!authorization.allowed) {
      return json({ ok: false, error: authorization.reason }, authorization.status);
    }
    return listApprovals(request, env);
  }

  const patchRequest = url.pathname === "/api/approvals/patch" && request.method === "POST";
  const match = url.pathname.match(/^\\/api\\/approvals\\/([^/]+)\\/decision$/);
  const decisionRequest = Boolean(match && request.method === "POST" && APPROVAL_ID.test(match[1]));
  if (!patchRequest && !decisionRequest) {
    return json({ ok: false, error: "method_not_allowed" }, 405, {
      Allow: url.pathname === "/api/approvals/patch" ? "POST" : "GET, POST"
    });
  }

  const authorization = await authorizeOwnerRequest(request, env);
  if (!authorization.allowed) {
    return json({ ok: false, error: authorization.reason }, authorization.status);
  }

  if (patchRequest) {
    const body = await readBoundedJsonRequest(request, MAX_BODY_BYTES);
    if (!body || Object.keys(body).some(key => !["objective", "repository", "branch", "expectedHeadSha", "patch", "filesChanged"].includes(key))) {
      return json({ ok: false, error: "invalid_patch_approval_request" }, 400);
    }
    const now = new Date().toISOString();
    const result = await requestPatchApproval(env, {
      actorId: authorization.principal.id,
      objective: body.objective,
      repository: body.repository,
      branch: body.branch,
      expectedHeadSha: body.expectedHeadSha,
      patch: body.patch,
      filesChanged: body.filesChanged,
      now,
      expiresAt: new Date(Date.parse(now) + 24 * 60 * 60 * 1000).toISOString()
    });
    return json({
      ok: result.ok,
      approvalId: result.approvalId,
      approvalStatus: result.approvalStatus,
      actionType: result.actionType,
      targetId: result.targetId,
      requestFingerprint: result.requestFingerprint,
      patchSha256: result.patchSha256,
      filesChanged: result.filesChanged,
      expiresAt: result.expiresAt,
      error: result.error
    }, result.status ?? 400);
  }

  const match = url.pathname.match(/^\/api\/approvals\/([^/]+)\/decision$/);
  if (!match || request.method !== "POST" || !APPROVAL_ID.test(match[1])) {
    return json({ ok: false, error: "method_not_allowed" }, 405, {
      Allow: "GET, POST"
    });
  }

  const body = await readBoundedJsonRequest(request, MAX_BODY_BYTES);
  if (!body || Object.keys(body).some(key => key !== "decision") ||
      !["approved", "rejected"].includes(body.decision)) {
    return json({ ok: false, error: "invalid_approval_decision" }, 400);
  }

  const result = await decideApproval(env, {
    approvalId: match[1],
    actorId: authorization.principal.id,
    decision: body.decision
  });
  return json({
    ok: result.ok,
    approvalId: result.approvalId,
    decision: result.decision,
    taskStatus: result.taskStatus,
    error: result.error
  }, result.status);
}
