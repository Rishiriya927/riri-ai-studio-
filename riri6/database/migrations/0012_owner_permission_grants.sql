-- RiRi 6.0 migration 0012: persisted owner permission grants.
-- Apply only to the dedicated RiRi 6.0 staging D1 after migrations 0001-0011.
-- No grants are seeded. Missing rows are denied by the runtime policy.
CREATE TABLE IF NOT EXISTS owner_permission_grants (
  owner_id TEXT NOT NULL,
  permission TEXT NOT NULL,
  granted INTEGER NOT NULL DEFAULT 0 CHECK(granted IN (0,1)),
  granted_by TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY(owner_id, permission),
  CHECK(length(owner_id) BETWEEN 1 AND 128),
  CHECK(length(permission) BETWEEN 1 AND 128)
);
CREATE INDEX IF NOT EXISTS idx_owner_permission_grants_owner_enabled
ON owner_permission_grants(owner_id, granted, permission);
