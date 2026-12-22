-- RiRi 6.0 migration 0007: voice age-category metadata.
-- Apply only to the dedicated RiRi 6.0 database after migrations 0001-0006.
-- This is descriptive voice-selection metadata, not a claim about a real speaker's age.
ALTER TABLE audio_voice_selections
  ADD COLUMN age_category TEXT NOT NULL DEFAULT 'mature_adult'
  CHECK (age_category IN ('baby','child','young','teen','mature_adult','senior'));
