-- RiRi 6.0 migration 0004: ledger idempotency and owner session storage.
-- Apply only after 0001, 0002 and 0003 on a dedicated RiRi 6.0 staging D1.
-- Additive only. Do not apply to RiRi 5.0 or an unverified database.

CREATE UNIQUE INDEX IF NOT EXISTS idx_credit_ledger_reference_once
ON credit_ledger(account_id, reference_type, reference_id, entry_type)
WHERE reference_type IS NOT NULL AND reference_id IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS idx_provider_usage_request_once
ON provider_usage(provider, provider_request_id, operation)
WHERE provider_request_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS owner_sessions (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL,
  token_digest TEXT NOT NULL UNIQUE,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  revoked_at INTEGER,
  mfa_verified INTEGER NOT NULL DEFAULT 0 CHECK (mfa_verified IN (0,1)),
  CHECK (expires_at > created_at)
);

CREATE INDEX IF NOT EXISTS idx_owner_sessions_owner_expiry
ON owner_sessions(owner_id, expires_at);
