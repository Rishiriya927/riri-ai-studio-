-- RiRi 6.0 migration 0003
-- Additive business, workflow, media and usage foundations.
-- Apply only to a dedicated RiRi 6.0 database after migrations 0001 and 0002.
-- This migration is intentionally additive and does not alter RiRi 5.0 or existing tables.

PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS channels (
  id TEXT PRIMARY KEY,
  platform TEXT NOT NULL CHECK (platform IN ('youtube','instagram','facebook','other')),
  display_name TEXT NOT NULL,
  external_account_id TEXT,
  status TEXT NOT NULL DEFAULT 'disconnected' CHECK (status IN ('disconnected','connected','revoked','error')),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE IF NOT EXISTS clients (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  email TEXT,
  company TEXT,
  status TEXT NOT NULL DEFAULT 'lead' CHECK (status IN ('lead','prospect','active','inactive','closed')),
  source TEXT,
  notes TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE IF NOT EXISTS workflow_runs (
  id TEXT PRIMARY KEY,
  project_id TEXT REFERENCES projects(id),
  task_id TEXT REFERENCES agent_tasks(id),
  workflow_type TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','running','waiting_approval','succeeded','failed','cancelled')),
  idempotency_key TEXT UNIQUE,
  input_json TEXT,
  result_json TEXT,
  error_code TEXT,
  started_at TEXT,
  finished_at TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE IF NOT EXISTS agent_registry (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  capabilities_json TEXT NOT NULL DEFAULT '[]',
  input_schema_json TEXT,
  output_schema_json TEXT,
  permission_scope TEXT NOT NULL DEFAULT 'internal_only',
  enabled INTEGER NOT NULL DEFAULT 0 CHECK (enabled IN (0,1)),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE IF NOT EXISTS media_assets (
  id TEXT PRIMARY KEY,
  project_id TEXT REFERENCES projects(id),
  task_id TEXT REFERENCES agent_tasks(id),
  object_key TEXT NOT NULL UNIQUE,
  media_type TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  size_bytes INTEGER NOT NULL CHECK (size_bytes >= 0),
  checksum_sha256 TEXT,
  language TEXT,
  metadata_json TEXT,
  visibility TEXT NOT NULL DEFAULT 'private' CHECK (visibility IN ('private','restricted')),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE IF NOT EXISTS provider_usage (
  id TEXT PRIMARY KEY,
  task_id TEXT REFERENCES agent_tasks(id),
  provider TEXT NOT NULL,
  model TEXT,
  operation TEXT NOT NULL,
  input_units INTEGER CHECK (input_units IS NULL OR input_units >= 0),
  output_units INTEGER CHECK (output_units IS NULL OR output_units >= 0),
  cost_minor INTEGER CHECK (cost_minor IS NULL OR cost_minor >= 0),
  currency TEXT NOT NULL DEFAULT 'INR',
  status TEXT NOT NULL DEFAULT 'recorded' CHECK (status IN ('estimated','recorded','failed','refunded')),
  provider_request_id TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE IF NOT EXISTS credit_ledger (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL,
  entry_type TEXT NOT NULL CHECK (entry_type IN ('grant','debit','credit','adjustment','reversal')),
  amount INTEGER NOT NULL CHECK (amount > 0),
  reference_type TEXT,
  reference_id TEXT,
  reason TEXT NOT NULL,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE IF NOT EXISTS approval_events (
  id TEXT PRIMARY KEY,
  approval_id TEXT NOT NULL REFERENCES approvals(id),
  event_type TEXT NOT NULL CHECK (event_type IN ('requested','approved','rejected','expired','cancelled')),
  actor_id TEXT NOT NULL,
  detail_json TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE INDEX IF NOT EXISTS idx_channels_platform_status ON channels(platform,status);
CREATE INDEX IF NOT EXISTS idx_clients_status_created ON clients(status,created_at);
CREATE INDEX IF NOT EXISTS idx_workflow_runs_status_created ON workflow_runs(status,created_at);
CREATE INDEX IF NOT EXISTS idx_media_assets_project_created ON media_assets(project_id,created_at);
CREATE INDEX IF NOT EXISTS idx_provider_usage_task_created ON provider_usage(task_id,created_at);
CREATE INDEX IF NOT EXISTS idx_provider_usage_provider_created ON provider_usage(provider,created_at);
CREATE INDEX IF NOT EXISTS idx_credit_ledger_account_created ON credit_ledger(account_id,created_at);
CREATE INDEX IF NOT EXISTS idx_approval_events_approval_created ON approval_events(approval_id,created_at);
