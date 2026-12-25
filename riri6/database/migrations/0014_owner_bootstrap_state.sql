-- RiRi 6.0 migration 0014: single-use first-owner bootstrap claim.
-- Apply only to the dedicated RiRi 6.0 staging D1 after migrations 0001-0013.
-- This migration creates state only; it does not seed credentials or grants.
CREATE TABLE IF NOT EXISTS owner_bootstrap_state (
  singleton_id INTEGER PRIMARY KEY CHECK (singleton_id = 1),
  owner_id TEXT NOT NULL UNIQUE,
  attempt_id TEXT NOT NULL UNIQUE,
  completed_at INTEGER NOT NULL CHECK (completed_at >= 0),
  CHECK (length(owner_id) BETWEEN 1 AND 128)
);
