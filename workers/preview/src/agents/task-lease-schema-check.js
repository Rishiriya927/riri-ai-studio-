// Read-only preflight for the optional agent task lease migration.
const REQUIRED_COLUMNS = Object.freeze(["claim_token", "lease_expires_at", "attempt_count"]);
const REQUIRED_INDEX = "idx_agent_tasks_lease_recovery";

export async function inspectTaskLeaseSchema(db) {
  if (!db || typeof db.prepare !== "function") {
    throw new TypeError("database_binding_required");
  }
  const table = await db.prepare("PRAGMA table_info(agent_tasks)").all();
  const columns = new Map((table?.results ?? []).map(row => [row.name, row]));
  const missingColumns = REQUIRED_COLUMNS.filter(name => !columns.has(name));

  const indexes = await db.prepare("PRAGMA index_list(agent_tasks)").all();
  const index = (indexes?.results ?? []).find(row => row.name === REQUIRED_INDEX);
  let indexColumns = [];
  if (index) {
    const info = await db.prepare("PRAGMA index_info(" + REQUIRED_INDEX + ")").all();
    indexColumns = (info?.results ?? [])
      .sort((a, b) => a.seqno - b.seqno)
      .map(row => row.name);
  }
  const expectedIndexColumns = ["status", "lease_expires_at", "attempt_count"];
  const indexCompatible = indexColumns.length === expectedIndexColumns.length &&
    indexColumns.every((name, i) => name === expectedIndexColumns[i]);

  return {
    ok: missingColumns.length === 0 && Boolean(index) && indexCompatible,
    table: "agent_tasks",
    requiredColumns: [...REQUIRED_COLUMNS],
    missingColumns,
    indexName: REQUIRED_INDEX,
    indexPresent: Boolean(index),
    indexColumns,
    indexCompatible
  };
}

export async function assertTaskLeaseSchema(db) {
  const result = await inspectTaskLeaseSchema(db);
  if (!result.ok) {
    const error = new Error("task_lease_schema_incompatible");
    error.code = "task_lease_schema_incompatible";
    error.missingColumns = result.missingColumns;
    error.indexPresent = result.indexPresent;
    error.indexCompatible = result.indexCompatible;
    throw error;
  }
  return result;
}
