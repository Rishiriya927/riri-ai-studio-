-- RiRi 6.0 migration 0005: Movie Studio story and editable timeline data.
-- Apply only to dedicated RiRi 6.0 staging after migrations 0001-0004.
-- Additive schema; never apply to RiRi 5.0.

CREATE TABLE IF NOT EXISTS story_projects (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id),
  title TEXT NOT NULL,
  logline TEXT NOT NULL,
  language TEXT NOT NULL,
  target_audience TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  UNIQUE(project_id)
);

CREATE TABLE IF NOT EXISTS story_characters (
  id TEXT PRIMARY KEY,
  story_project_id TEXT NOT NULL REFERENCES story_projects(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  species TEXT NOT NULL,
  role TEXT NOT NULL,
  profile_json TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE IF NOT EXISTS story_scenes (
  id TEXT PRIMARY KEY,
  story_project_id TEXT NOT NULL REFERENCES story_projects(id) ON DELETE CASCADE,
  sequence INTEGER NOT NULL CHECK(sequence > 0),
  scene_json TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  UNIQUE(story_project_id, sequence)
);

CREATE TABLE IF NOT EXISTS movie_timelines (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id),
  duration_ms INTEGER NOT NULL CHECK(duration_ms > 0),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE IF NOT EXISTS movie_timeline_tracks (
  id TEXT PRIMARY KEY,
  timeline_id TEXT NOT NULL REFERENCES movie_timelines(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK(kind IN ('dialogue','narration','music','sound_effect','subtitle')),
  language TEXT NOT NULL,
  asset_id TEXT NOT NULL REFERENCES media_assets(id),
  start_ms INTEGER NOT NULL CHECK(start_ms >= 0),
  duration_ms INTEGER NOT NULL CHECK(duration_ms > 0),
  gain_millidb INTEGER NOT NULL CHECK(gain_millidb BETWEEN -60000 AND 12000),
  muted INTEGER NOT NULL DEFAULT 0 CHECK(muted IN (0,1)),
  UNIQUE(timeline_id, id)
);

CREATE INDEX IF NOT EXISTS idx_story_scenes_project_sequence ON story_scenes(story_project_id,sequence);
CREATE INDEX IF NOT EXISTS idx_timeline_tracks_timeline ON movie_timeline_tracks(timeline_id,start_ms);
