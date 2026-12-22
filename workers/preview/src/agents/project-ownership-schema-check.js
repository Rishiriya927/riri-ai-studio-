// Read-only preflight for the proposed project ownership mapping.
// This module never creates tables or mutates project ownership data.
const OWNERSHIP_COLUMNS = Object.freeze([
  "id", "project_id", "owner_id", "role", "created_at"
]);

async function tableInfo(db, table) {
  const result = await db.prepare("PRAGMA table_info(" + table + ")").all();
  return result?.results ?? [];
}

export async function inspectProjectOwnershipSchema(db) {
  if (!db || typeof db.prepare !== "function") {
    throw new TypeError("database_binding_required");
  }

  const projectColumns = await tableInfo(db, "projects");
  const projectId = projectColumns.find(column => column.name === "id");
  const ownershipColumns = await tableInfo(db, "project_owners");
  const ownershipNames = new Set(ownershipColumns.map(column => column.name));
  const missingOwnershipColumns = OWNERSHIP_COLUMNS.filter(name => !ownershipNames.has(name));
  const ownershipTableExists = ownershipColumns.length > 0;

  return {
    ok: Boolean(projectId?.pk) && ownershipTableExists && missingOwnershipColumns.length === 0,
    projectTableExists: projectColumns.length > 0,
    projectIdPrimaryKey: Boolean(projectId?.pk),
    ownershipTableExists,
    requiredOwnershipColumns: [...OWNERSHIP_COLUMNS],
    missingOwnershipColumns
  };
}

export async function assertProjectOwnershipSchema(db) {
  const result = await inspectProjectOwnershipSchema(db);
  if (!result.ok) {
    const error = new Error("project_ownership_schema_incompatible");
    error.code = "project_ownership_schema_incompatible";
    error.missingOwnershipColumns = result.missingOwnershipColumns;
    error.projectIdPrimaryKey = result.projectIdPrimaryKey;
    throw error;
  }
  return result;
}
