-- RiRi 6.0 migration 0002
-- Adds the legacy approval fields required by the API and Business HQ.
-- Apply only after 0001_initial.sql on a fresh database.
-- The current development D1 database already received these columns manually;
-- do not apply this migration to that database.

ALTER TABLE approvals ADD COLUMN action_type TEXT NOT NULL DEFAULT 'general';
ALTER TABLE approvals ADD COLUMN title TEXT NOT NULL DEFAULT '';
ALTER TABLE approvals ADD COLUMN details TEXT;
