-- Durable, bounded per-task inputs for restart-safe dependency-wave continuation.
-- Migration code only; do not apply without separate explicit approval.
ALTER TABLE orchestrator_plan_tasks ADD COLUMN input_json TEXT NOT NULL DEFAULT '{}';
