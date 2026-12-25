import { authorizeOwnerRequest } from "../auth/permissions.js";
import { readBoundedJsonRequest } from "../http/body.js";
import { consumeRiRiAgentTaskBatch } from "./runtime-adapters.js";

const MAX_BODY_BYTES = 4096;
const MAX_BATCH_SIZE = 5;

function json(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" }
  });
}

async function authorizeProject(env, ownerId, projectId) {
  const row = await env.RIRI6_DB.prepare(
    "SELECT 1 AS allowed FROM project_owners WHERE project_id=?1 AND owner_id=?2 AND role='owner' LIMIT 1"
  ).bind(projectId, ownerId).first();
  return row?.allowed === 1;
}

// Explicit, owner-authenticated, project-scoped execution entry point.
// It remains inert unless a staging environment explicitly enables the flag.
// Only operations admitted by trustedOperationPolicyForAgent can execute.
export async function handleAgentExecutionApi(request, env) {
  if (request.method !== "POST") return json({ ok: false, error: "method_not_allowed" }, 405);
  if (env?.AGENT_READONLY_EXECUTION_ENABLED !== "true") {
    return json({ ok: false, error: "agent_execution_disabled" }, 503);
  }
  if (!env?.RIRI6_DB || !env?.OWNER_ID || !env?.RIRI6_APP_ORIGIN) {
    return json({ ok: false, error: "service_unavailable" }, 503);
  }
  if (request.headers.get("Origin") !== env.RIRI6_APP_ORIGIN) {
    return json({ ok: false, error: "origin_not_allowed" }, 403);
  }
  const authorization = await authorizeOwnerRequest(request, env);
  if (!authorization.allowed) return json({ ok: false, error: authorization.reason }, authorization.status);

  const body = await readBoundedJsonRequest(request, MAX_BODY_BYTES);
  if (!body || typeof body !== "object" || Array.isArray(body) ||
      Object.keys(body).some(key => !["projectId", "batchSize"].includes(key)) ||
      body.projectId !== "riri-6" ||
      (body.batchSize !== undefined && (!Number.isInteger(body.batchSize) || body.batchSize < 1 || body.batchSize > MAX_BATCH_SIZE))) {
    return json({ ok: false, error: "invalid_execution_request" }, 400);
  }
  try {
    if (!(await authorizeProject(env, authorization.principal.id, body.projectId))) {
      return json({ ok: false, error: "project_not_found" }, 404);
    }
  } catch {
    return json({ ok: false, error: "project_access_unavailable" }, 503);
  }

  const result = await consumeRiRiAgentTaskBatch({
    env,
    actorId: authorization.principal.id,
    projectId: body.projectId,
    batchSize: body.batchSize ?? MAX_BATCH_SIZE
  });
  return json(result, result.status ?? (result.ok ? 200 : 503));
}
