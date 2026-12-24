-- Additive preview schema for owner TOTP MFA.
-- Migration code only. Do not apply to any database without explicit owner approval.
CREATE TABLE IF NOT EXISTS owner_totp_credentials (
  owner_id TEXT PRIMARY KEY,
  encrypted_secret TEXT NOT NULL,
  last_used_counter INTEGER NOT NULL DEFAULT -1 CHECK (last_used_counter >= -1),
  mfa_enabled INTEGER NOT NULL DEFAULT 0 CHECK (mfa_enabled IN (0, 1)),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS owner_mfa_challenges (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL,
  attempt_id TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  consumed_at INTEGER,
  CHECK (expires_at > created_at)
);
CREATE INDEX IF NOT EXISTS idx_owner_mfa_challenges_expiry
  ON owner_mfa_challenges(owner_id, expires_at, consumed_at);
