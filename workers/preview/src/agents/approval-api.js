import { authorizeOwnerRequest } from "../auth/permissions.js";
import { readBoundedJsonRequest } from "../http/body.js";
import { decideApproval } from "./approval-execution-gate.js";

const MAX_BODY_BYTES = 2048;
const APPROVAL_ID = /^[0-9a-f-]{36}$/i;

function json(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store"
    }
  });
}

export async function handleApprovalApi(request, env) {
  if (!env?.RIRI6_DB || typeof env.OWNER_ID !== "string" || !env.OWNER_ID.trim()) {
    return json({ ok: false, error: "service_unavailable" }, 503);
  }
  const url = new URL(request.url);
  const match = url.pathname.match(/^\/api\/approvals\/([^/]+)\/decision$/);
  if (!match || request.method !== "POST" || !APPROVAL_ID.test(match[1])) {
    return json({ ok: false, error: "method_not_allowed" }, 405, {
      Allow: "POST"
    });
  }

  const authorization = await authorizeOwnerRequest(request, env);
  if (!authorization.allowed) {
    return json({ ok: false, error: authorization.reason }, authorization.status);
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
    error: result.error
  }, result.status);
}
