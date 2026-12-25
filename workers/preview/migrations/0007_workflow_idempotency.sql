-- Durable deduplication guard for queue insertion and crash recovery.
-- Migration code only. Do NOT apply to staging or production without separate
-- explicit owner approval. This index intentionally fails closed if existing
-- non-empty idempotency keys are duplicated; inspect and reconcile duplicates
-- before any separately approved rollout. No rows are deleted or rewritten.
CREATE UNIQUE INDEX IF NOT EXISTS idx_workflow_runs_idempotency_key
  ON workflow_runs(idempotency_key)
  WHERE idempotency_key IS NOT NULL AND idempotency_key <> '';
