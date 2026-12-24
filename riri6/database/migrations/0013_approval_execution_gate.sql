-- RiRi 6.0 migration 0013: action/target/fingerprint-bound single-use approvals.
-- Additive only. Do not apply to any database without explicit owner approval.
ALTER TABLE approvals ADD COLUMN target_id TEXT;
ALTER TABLE approvals ADD COLUMN request_fingerprint TEXT;
ALTER TABLE approvals ADD COLUMN expires_at TEXT;
ALTER TABLE approvals ADD COLUMN budget_limit_minor INTEGER CHECK (budget_limit_minor IS NULL OR budget_limit_minor >= 0);
ALTER TABLE approvals ADD COLUMN budget_currency TEXT;
ALTER TABLE approvals ADD COLUMN consumed_at TEXT;
ALTER TABLE approvals ADD COLUMN executed_by TEXT;

CREATE INDEX IF NOT EXISTS idx_approvals_execution_lookup
  ON approvals(status, action_kind, target_id, expires_at, consumed_at);
