-- The study log (#33): one row per topic the learner struggled with, worked out or decided, and
-- each exercise's status. Rows are updated in place; history_json keeps the last 15 changes,
-- each with the fields it replaced (prev), for provenance and undo.
CREATE TABLE study_log (
  id TEXT PRIMARY KEY,
  notebook_id TEXT NOT NULL REFERENCES notebooks(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('misconception', 'insight', 'exercise', 'decision')),
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  status TEXT,
  source_id TEXT REFERENCES sources(id) ON DELETE SET NULL,
  chapter TEXT,
  exercise TEXT,
  refs_json TEXT NOT NULL DEFAULT '[]',
  history_json TEXT NOT NULL DEFAULT '[]',
  thread_id TEXT REFERENCES threads(id) ON DELETE SET NULL,
  resolved_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  CHECK (
    (kind = 'misconception' AND coalesce(status IN ('open', 'resolved'), 0)) OR
    (kind = 'exercise' AND coalesce(status IN ('todo', 'in_progress', 'done', 'skipped'), 0)) OR
    (kind IN ('insight', 'decision') AND status IS NULL)
  )
);

CREATE INDEX idx_study_log_notebook ON study_log(notebook_id, kind, status, updated_at DESC);
CREATE INDEX idx_study_log_place ON study_log(notebook_id, source_id, chapter);
