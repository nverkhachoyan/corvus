-- Notebooks (ADR-0010): each source, thread and artifact belongs to one. Everything that
-- existed before moves into the 'default' notebook. SQLite can't add a NOT NULL column without
-- a default, so the columns default to 'default'; the code always passes a notebook id.
CREATE TABLE notebooks (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  created_at TEXT NOT NULL
);
INSERT INTO notebooks (id, name, created_at)
  VALUES ('default', 'My notebook', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));

-- No cascade on sources: deleting a notebook removes its sources first, through the code
-- that also deletes Corvus's copies of uploads and guides.
ALTER TABLE sources ADD COLUMN notebook_id TEXT NOT NULL DEFAULT 'default'
  REFERENCES notebooks(id);
ALTER TABLE threads ADD COLUMN notebook_id TEXT NOT NULL DEFAULT 'default'
  REFERENCES notebooks(id) ON DELETE CASCADE;
ALTER TABLE artifacts ADD COLUMN notebook_id TEXT NOT NULL DEFAULT 'default'
  REFERENCES notebooks(id) ON DELETE CASCADE;

CREATE INDEX idx_sources_notebook_id ON sources(notebook_id);
CREATE INDEX idx_threads_notebook_id ON threads(notebook_id);
CREATE INDEX idx_artifacts_notebook_id ON artifacts(notebook_id);
