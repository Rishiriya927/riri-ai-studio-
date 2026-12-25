-- Canonical additive lease schema for atomic D1 task claiming.
-- This is the only migration that adds agent_tasks lease columns.
-- Read-only staging inspection on 2026-12-25 confirmed all three columns and
-- idx_agent_tasks_lease_recovery are absent. No migration was applied.
-- Do not apply to staging/production without explicit owner approval.
ALTER TABLE agent_tasks ADD COLUMN attempt_count INTEGER NOT NULL DEFAULT 0 CHECK (attempt_count >= 0);
ALTER TABLE agent_tasks ADD COLUMN claim_token TEXT;
ALTER TABLE agent_tasks ADD COLUMN lease_expires_at TEXT;

CREATE UNIQUE INDEX idx_agent_tasks_claim_token
  ON agent_tasks(claim_token)
  WHERE claim_token IS NOT NULL;

CREATE INDEX idx_agent_tasks_lease_recovery
  ON agent_tasks(status, lease_expires_at, attempt_count);
