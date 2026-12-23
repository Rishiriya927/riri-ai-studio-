-- RiRi 6.0 migration 0010: server-managed owner credentials and one-time MFA challenges.
-- Apply only to the dedicated RiRi 6.0 staging D1 after migrations 0001-0009.
-- No owner credential or MFA secret is seeded by this migration.
CREATE TABLE IF NOT EXISTS owner_credentials (
  owner_id TEXT PRIMARY KEY,
  credential_hash TEXT NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 1 CHECK(enabled IN (0,1)),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS owner_mfa_challenges (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL,
  attempt_id TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0 CHECK(attempts >= 0),
  consumed_at INTEGER,
  CHECK(expires_at > created_at)
);
CREATE INDEX IF NOT EXISTS idx_owner_mfa_challenges_expiry
ON owner_mfa_challenges(owner_id, expires_at, consumed_at);
