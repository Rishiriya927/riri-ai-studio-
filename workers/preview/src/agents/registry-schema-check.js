const REQUIRED_COLUMNS = Object.freeze({
  agent_registry: [
    "id", "name", "description", "capabilities_json", "input_schema_json",
    "output_schema_json", "permission_scope", "enabled", "created_at", "updated_at"
  ]
});

// Read-only preflight. This deliberately performs no migration or data mutation.
export async function inspectAgentRegistrySchema(db) {
  if (!db || typeof db.prepare !== "function") throw new TypeError("database_binding_required");
  const rows = await db.prepare("PRAGMA table_info(agent_registry)").all();
  const actual = new Set((rows?.results ?? []).map(row => row.name).filter(name => typeof name === "string"));
  const missing = REQUIRED_COLUMNS.agent_registry.filter(name => !actual.has(name));
  return {
    ok: missing.length === 0,
    table: "agent_registry",
    requiredColumns: [...REQUIRED_COLUMNS.agent_registry],
    missingColumns: missing
  };
}

export async function assertAgentRegistrySchema(db) {
  const result = await inspectAgentRegistrySchema(db);
  if (!result.ok) {
    const error = new Error("agent_registry_schema_incompatible");
    error.code = "agent_registry_schema_incompatible";
    error.missingColumns = result.missingColumns;
    throw error;
  }
  return result;
}
