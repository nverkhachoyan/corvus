CREATE TABLE podcasts (
  id TEXT PRIMARY KEY,
  notebook_id TEXT NOT NULL REFERENCES notebooks(id) ON DELETE CASCADE,
  thread_id TEXT REFERENCES threads(id) ON DELETE SET NULL,
  title TEXT NOT NULL,
  status TEXT NOT NULL CHECK(
    status IN ('queued', 'scripting', 'synthesizing', 'stitching', 'ready', 'failed', 'cancelled')
  ),
  stage_detail TEXT,
  progress_done INTEGER NOT NULL DEFAULT 0,
  progress_total INTEGER NOT NULL DEFAULT 0,
  scope_json TEXT NOT NULL,
  options_json TEXT NOT NULL,
  script_json TEXT,
  provenance_json TEXT NOT NULL DEFAULT '[]',
  audio_file TEXT,
  duration_sec REAL,
  bytes INTEGER,
  model TEXT,
  tts_model TEXT,
  error TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  completed_at TEXT
);

CREATE INDEX idx_podcasts_notebook ON podcasts(notebook_id, created_at DESC);
