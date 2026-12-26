-- Additive durable task-queue fields for RiRi 6.0.
-- Code only: do not apply this migration without explicit owner approval
-- and a fresh staging database/schema preflight.
ALTER TABLE agent_tasks ADD COLUMN attempt_count INTEGER NOT NULL DEFAULT 0 CHECK (attempt_count >= 0);
ALTER TABLE agent_tasks ADD COLUMN max_attempts INTEGER NOT NULL DEFAULT 3 CHECK (max_attempts BETWEEN 1 AND 10);
ALTER TABLE agent_tasks ADD COLUMN claim_token TEXT;
ALTER TABLE agent_tasks ADD COLUMN lease_expires_at TEXT;
ALTER TABLE agent_tasks ADD COLUMN last_error TEXT;
ALTER TABLE agent_tasks ADD COLUMN started_at TEXT;
ALTER TABLE agent_tasks ADD COLUMN completed_at TEXT;

CREATE UNIQUE INDEX idx_agent_tasks_claim_token
  ON agent_tasks(claim_token) WHERE claim_token IS NOT NULL;
CREATE INDEX idx_agent_tasks_durable_claim
  ON agent_tasks(project_id, status, created_at, attempt_count);
CREATE INDEX idx_agent_tasks_expired_lease
  ON agent_tasks(status, lease_expires_at, attempt_count);
