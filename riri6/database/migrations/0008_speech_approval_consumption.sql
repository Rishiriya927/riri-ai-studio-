-- RiRi 6.0 migration 0008: durable single-use speech approval consumption.
-- Apply only to the dedicated RiRi 6.0 D1 database after migrations 0001-0007.
CREATE TABLE IF NOT EXISTS speech_approval_consumptions (
  request_id TEXT PRIMARY KEY,
  request_fingerprint TEXT NOT NULL,
  approved_by TEXT NOT NULL,
  approved_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  max_cost_minor INTEGER NOT NULL CHECK(max_cost_minor >= 0),
  currency TEXT NOT NULL CHECK(length(currency) = 3),
  consumed_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_speech_approval_expiry ON speech_approval_consumptions(expires_at);
