import { authorizeOwnerRequest } from "../auth/permissions.js";
import { readBoundedJsonRequest } from "../http/body.js";
import { executeApprovedPatch } from "./approved-patch-executor.js";

const APPROVAL_ID = /^[0-9a-f-]{36}$/i;
const MAX_BODY_BYTES = 4096;

function json(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" }
  });
}

async function providerRequest(provider, path, init = {}) {
  const response = await provider.fetch(new Request("https://github-patch-provider.internal" + path, init));
  if (!response.ok) throw new Error("patch_provider_unavailable");
  const body = await response.json();
  if (!body || typeof body !== "object" || Array.isArray(body)) throw new Error("patch_provider_invalid_response");
  return body;
}

// Owner-authenticated execution route. The provider is a separately deployed,
// explicitly bound service; absence or failure blocks execution before approval
// consumption. The provider must enforce expectedHeadSha again on its write.
export async function handleApprovedPatchExecutionApi(request, env, approvalId) {
  if (request.method !== "POST") return json({ ok: false, error: "method_not_allowed" }, 405);
  if (!APPROVAL_ID.test(approvalId ?? "")) return json({ ok: false, error: "invalid_approval_id" }, 400);
  if (!env?.RIRI6_DB || !env?.OWNER_ID || !env?.RIRI6_APP_ORIGIN) {
    return json({ ok: false, error: "service_unavailable" }, 503);
  }
  if (request.headers.get("Origin") !== env.RIRI6_APP_ORIGIN) {
    return json({ ok: false, error: "origin_not_allowed" }, 403);
  }
  const authorization = await authorizeOwnerRequest(request, env);
  if (!authorization.allowed) return json({ ok: false, error: authorization.reason }, authorization.status);

  const body = await readBoundedJsonRequest(request, MAX_BODY_BYTES);
  if (!body || Object.keys(body).some(key => key !== "requestFingerprint") ||
      typeof body.requestFingerprint !== "string" || !/^[a-f0-9]{64}$/.test(body.requestFingerprint)) {
    return json({ ok: false, error: "invalid_patch_execution_request" }, 400);
  }
  const provider = env.GITHUB_PATCH_PROVIDER;
  if (!provider || typeof provider.fetch !== "function") {
    return json({ ok: false, error: "patch_provider_not_configured" }, 503);
  }

  let row;
  try {
    row = await env.RIRI6_DB.prepare(
      "SELECT id, action_type, target_id, details, request_fingerprint, budget_limit_minor, budget_currency, status FROM approvals WHERE id=?1 LIMIT 1"
    ).bind(approvalId).first();
  } catch {
    return json({ ok: false, error: "approval_lookup_unavailable" }, 503);
  }
  if (!row || row.status !== "approved" || row.request_fingerprint !== body.requestFingerprint ||
      typeof row.details !== "string") {
    return json({ ok: false, error: "approved_patch_not_found_or_mismatched" }, 409);
  }
  let action;
  try { action = JSON.parse(row.details); } catch { return json({ ok: false, error: "approved_patch_payload_invalid" }, 409); }

  const getCurrentHead = async scope => {
    const query = new URLSearchParams({ repository: scope.repository, branch: scope.branch });
    const result = await providerRequest(provider, "/head?" + query.toString());
    if (typeof result.headSha !== "string") throw new Error("patch_provider_invalid_head");
    return result.headSha;
  };
  const applyPatch = async payload => {
    const result = await providerRequest(provider, "/apply", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload)
    });
    if (result.ok !== true || typeof result.commitSha !== "string" || !/^[a-f0-9]{40}$/i.test(result.commitSha)) {
      throw new Error("patch_provider_apply_failed");
    }
    return { ok: true, commitSha: result.commitSha };
  };

  const result = await executeApprovedPatch(env, {
    approvalId,
    actorId: authorization.principal.id,
    actionType: row.action_type,
    targetId: row.target_id,
    action,
    requestFingerprint: body.requestFingerprint,
    budgetLimitMinor: row.budget_limit_minor ?? null,
    budgetCurrency: row.budget_currency ?? null,
    actualCostMinor: 0,
    getCurrentHead,
    applyPatch
  });
  return json({
    ok: result.ok,
    approvalId,
    outcome: result.outcome,
    commitSha: result.result?.commitSha,
    error: result.error,
    approvalConsumed: result.approvalConsumed === true
  }, result.status ?? (result.ok ? 200 : 409));
}
