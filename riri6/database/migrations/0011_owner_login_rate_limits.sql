-- RiRi 6.0 migration 0011: persistent owner login source throttling.
-- Apply only to the dedicated RiRi 6.0 staging D1 after migrations 0001-0010.
-- The table stores only a SHA-256 digest of a server-derived source key.
CREATE TABLE IF NOT EXISTS owner_auth_attempt_limits (
  source_key_hash TEXT PRIMARY KEY CHECK(length(source_key_hash) = 64),
  window_started_at INTEGER NOT NULL,
  attempts INTEGER NOT NULL CHECK(attempts >= 1),
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_owner_auth_attempt_limits_updated
ON owner_auth_attempt_limits(updated_at);
