-- RiRi 6.0 additive agent-task lease fields.
-- REVIEW ONLY: do not apply to staging/production until explicitly approved.
ALTER TABLE agent_tasks ADD COLUMN claim_token TEXT;
ALTER TABLE agent_tasks ADD COLUMN lease_expires_at TEXT;
ALTER TABLE agent_tasks ADD COLUMN attempt_count INTEGER NOT NULL DEFAULT 0 CHECK (attempt_count >= 0);
CREATE INDEX IF NOT EXISTS idx_agent_tasks_lease_recovery
  ON agent_tasks(status, lease_expires_at, attempt_count);
