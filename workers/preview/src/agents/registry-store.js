import { AGENTS } from "./registry.js";

const READ_ONLY_RUNTIME_AGENT_IDS = new Set([
  "orchestrator",
  "developer",
  "github-ops",
  "cloudflare-ops"
]);

function asJson(value) {
  return JSON.stringify(value);
}

// Build additive, idempotent registry statements. New agents are disabled by
// default; existing enabled flags are deliberately preserved on conflict.
// The optional activation switch can enable only the bounded read-only runtime
// agents. It never enables backend, database, QA, security, or research agents.
export function buildAgentRegistryStatements(db, agents = AGENTS, {
  enableReadOnlyRuntimeAgents = false
} = {}) {
  if (!db || typeof db.prepare !== "function") throw new TypeError("database_binding_required");
  if (!Array.isArray(agents)) throw new TypeError("agents_array_required");
  if (typeof enableReadOnlyRuntimeAgents !== "boolean") {
    throw new TypeError("invalid_registry_activation_option");
  }

  return agents.map(agent => {
    if (!agent || typeof agent.id !== "string" || !agent.id.trim()) {
      throw new TypeError("invalid_agent_id");
    }
    const enabled = enableReadOnlyRuntimeAgents && READ_ONLY_RUNTIME_AGENT_IDS.has(agent.id) ? 1 : 0;
    return db.prepare(
      "INSERT INTO agent_registry (id, name, description, capabilities_json, input_schema_json, output_schema_json, permission_scope, enabled) " +
      "VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8) " +
      "ON CONFLICT(id) DO UPDATE SET name=excluded.name, description=excluded.description, " +
      "capabilities_json=excluded.capabilities_json, input_schema_json=excluded.input_schema_json, " +
      "output_schema_json=excluded.output_schema_json, permission_scope=excluded.permission_scope, " +
      "enabled=CASE WHEN excluded.enabled=1 THEN 1 ELSE agent_registry.enabled END, " +
      "updated_at=CURRENT_TIMESTAMP"
    ).bind(
      agent.id,
      agent.name,
      agent.description,
      asJson(agent.capabilities),
      asJson(agent.inputSchema ?? {}),
      asJson(agent.outputSchema ?? {}),
      agent.permissionScope,
      enabled
    );
  });
}

// Explicit maintenance operation only. It is not called from HTTP routes or
// Worker startup, and should be invoked only after staging schema review.
// Passing enableReadOnlyRuntimeAgents=true is a separate, deliberate action.
export async function syncAgentRegistry(db, agents = AGENTS, options = {}) {
  const statements = buildAgentRegistryStatements(db, agents, options);
  if (statements.length === 0) return { synced: 0 };
  await db.batch(statements);
  return { synced: statements.length };
}
