-- The agent's edits to files in git and folder sources (#36). Each row keeps the file's text
-- before and after, so an edit can be shown as a diff and undone while the file still reads as
-- the edit left it (after_version). before_text is NULL when the edit created the file.
CREATE TABLE source_edits (
  id TEXT PRIMARY KEY,
  source_id TEXT NOT NULL REFERENCES sources(id) ON DELETE CASCADE,
  path TEXT NOT NULL,
  thread_id TEXT REFERENCES threads(id) ON DELETE SET NULL,
  before_text TEXT,
  after_text TEXT NOT NULL,
  after_version TEXT NOT NULL,
  added INTEGER NOT NULL,
  removed INTEGER NOT NULL,
  created_at TEXT NOT NULL,
  undone_at TEXT
);

CREATE INDEX idx_source_edits_thread ON source_edits(thread_id, created_at);
CREATE INDEX idx_source_edits_file ON source_edits(source_id, path, created_at);
