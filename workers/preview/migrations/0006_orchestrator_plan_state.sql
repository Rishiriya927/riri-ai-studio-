-- Additive durable orchestration-plan metadata for dependency-wave advancement.
-- Migration code only. Do NOT apply to staging or production without separate explicit approval.
-- Existing agent_tasks/workflow_runs remain the execution queue and per-task result source.
CREATE TABLE IF NOT EXISTS orchestrator_plans (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  owner_id TEXT NOT NULL,
  idempotency_key TEXT NOT NULL,
  plan_json TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'queued'
    CHECK (status IN ('queued', 'running', 'succeeded', 'failed', 'blocked', 'cancelled')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (owner_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_orchestrator_plans_project_status
  ON orchestrator_plans(project_id, status, updated_at);

CREATE TABLE IF NOT EXISTS orchestrator_plan_tasks (
  plan_id TEXT NOT NULL,
  plan_task_id TEXT NOT NULL,
  agent_id TEXT NOT NULL,
  operation_id TEXT NOT NULL,
  depends_on_json TEXT NOT NULL DEFAULT '[]',
  agent_task_id TEXT,
  workflow_run_id TEXT,
  state TEXT NOT NULL DEFAULT 'pending'
    CHECK (state IN ('pending', 'queued', 'running', 'succeeded', 'failed', 'blocked', 'cancelled')),
  result_json TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (plan_id, plan_task_id),
  FOREIGN KEY (plan_id) REFERENCES orchestrator_plans(id) ON DELETE CASCADE,
  FOREIGN KEY (agent_task_id) REFERENCES agent_tasks(id),
  FOREIGN KEY (workflow_run_id) REFERENCES workflow_runs(id)
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_orchestrator_plan_task_queue_id
  ON orchestrator_plan_tasks(agent_task_id)
  WHERE agent_task_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_orchestrator_plan_tasks_state
  ON orchestrator_plan_tasks(plan_id, state, plan_task_id);
