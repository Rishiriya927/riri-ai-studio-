-- RiRi 6.0 migration 0006: owner-selected audio voice preferences.
-- Apply only to dedicated RiRi 6.0 staging after migrations 0001-0005.
-- Stores selection metadata only; it does not provision or invoke a voice provider.

CREATE TABLE IF NOT EXISTS audio_voice_selections (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  language TEXT NOT NULL CHECK(language IN ('en','hi')),
  voice_gender TEXT NOT NULL CHECK(voice_gender IN ('male','female')),
  voice_label TEXT NOT NULL,
  provider TEXT NOT NULL DEFAULT 'manual',
  provider_voice_id TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  UNIQUE(project_id, language)
);
CREATE INDEX IF NOT EXISTS idx_audio_voice_project ON audio_voice_selections(project_id, language);
