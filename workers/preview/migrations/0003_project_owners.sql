-- RiRi 6.0 project ownership mapping.
-- REVIEW ONLY: additive migration; do not apply without explicit approval.
-- Projects has no owner_id column, so ownership is modeled separately.
CREATE TABLE IF NOT EXISTS project_owners (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  owner_id TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'owner' CHECK (role IN ('owner', 'editor', 'viewer')),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (project_id, owner_id)
);

CREATE INDEX IF NOT EXISTS idx_project_owners_owner_project
  ON project_owners(owner_id, project_id);
