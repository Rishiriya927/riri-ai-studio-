-- RiRi 6.0 migration 0009: encrypted owner TOTP credential state and replay guard.
-- Apply only to the dedicated RiRi 6.0 staging D1 after migrations 0001-0008.
-- This file is migration code only; do not apply without explicit owner approval.
CREATE TABLE IF NOT EXISTS owner_totp_credentials (
  owner_id TEXT PRIMARY KEY,
  encrypted_secret TEXT NOT NULL,
  last_used_counter INTEGER NOT NULL DEFAULT -1 CHECK(last_used_counter >= -1),
  mfa_enabled INTEGER NOT NULL DEFAULT 0 CHECK(mfa_enabled IN (0,1)),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
