import { authorizeOwnerRequest } from "../auth/permissions.js";
import { readBoundedJsonRequest } from "../http/body.js";
import { AGENTS } from "./registry.js";
import { assertAgentRegistrySchema } from "./registry-schema-check.js";
import { buildAgentRegistryStatements } from "./registry-store.js";

const MAX_BODY_BYTES = 1024;
const READ_ONLY_RUNTIME_AGENT_IDS = ["orchestrator", "github-ops", "cloudflare-ops"];

function json(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" }
  });
}

// Manual owner-only maintenance endpoint. It is inert unless separately
// enabled in the Preview environment, and activation requires an explicit
// request body. No startup hook or scheduled job invokes this operation.
export async function handleAgentRegistrySyncApi(request, env) {
  if (request.method !== "POST") return json({ ok: false, error: "method_not_allowed" }, 405);
  if (env?.AGENT_REGISTRY_SYNC_ENABLED !== "true") {
    return json({ ok: false, error: "agent_registry_sync_disabled" }, 503);
  }
  if (!env?.RIRI6_DB || !env?.OWNER_ID || !env?.RIRI6_APP_ORIGIN) {
    return json({ ok: false, error: "service_unavailable" }, 503);
  }
  if (request.headers.get("Origin") !== env.RIRI6_APP_ORIGIN) {
    return json({ ok: false, error: "origin_not_allowed" }, 403);
  }

  const authorization = await authorizeOwnerRequest(request, env, {
    permissions: ["agent_registry:sync"]
  });
  if (!authorization.allowed) {
    return json({ ok: false, error: authorization.reason }, authorization.status);
  }

  const body = await readBoundedJsonRequest(request, MAX_BODY_BYTES);
  if (!body || typeof body !== "object" || Array.isArray(body) ||
      Object.keys(body).some(key => key !== "activateReadOnlyRuntimeAgents") ||
      typeof body.activateReadOnlyRuntimeAgents !== "boolean") {
    return json({ ok: false, error: "invalid_registry_sync_request" }, 400);
  }

  try {
    await assertAgentRegistrySchema(env.RIRI6_DB);
    // Establish the canonical RiRi 6.0 project and verified owner mapping
    // before the registry is made available to project-scoped task APIs.
    const statements = [
      env.RIRI6_DB.prepare(
        "INSERT INTO projects (id, name, description, status) VALUES ('riri-6', 'RiRi 6.0', 'RiRi AI Autonomous Business OS 6.0', 'active') ON CONFLICT(id) DO NOTHING"
      ),
      env.RIRI6_DB.prepare(
        "INSERT INTO project_owners (id, project_id, owner_id, role) VALUES (?1, 'riri-6', ?2, 'owner') ON CONFLICT(project_id, owner_id) DO NOTHING"
      ).bind(crypto.randomUUID(), authorization.principal.id),
      ...buildAgentRegistryStatements(env.RIRI6_DB, AGENTS, {
        enableReadOnlyRuntimeAgents: body.activateReadOnlyRuntimeAgents
      })
    ];
    const enabledAgentIds = body.activateReadOnlyRuntimeAgents ? READ_ONLY_RUNTIME_AGENT_IDS : [];
    statements.push(env.RIRI6_DB.prepare(
      "INSERT INTO audit_logs (id, actor_id, action, target_type, target_id, detail_json) VALUES (?1, ?2, 'agent_registry_synced', 'agent_registry', ?3, ?4)"
    ).bind(
      crypto.randomUUID(),
      authorization.principal.id,
      "riri-6",
      JSON.stringify({
        agentCount: AGENTS.length,
        activationRequested: body.activateReadOnlyRuntimeAgents,
        enabledAgentIds
      })
    ));
    await env.RIRI6_DB.batch(statements);
    return json({
      ok: true,
      synced: AGENTS.length,
      activationRequested: body.activateReadOnlyRuntimeAgents,
      enabledAgentIds,
      note: "Registry sync completed. Scheduled execution and provider readiness are separate controls."
    });
  } catch {
    return json({ ok: false, error: "agent_registry_sync_unavailable" }, 503);
  }
}
