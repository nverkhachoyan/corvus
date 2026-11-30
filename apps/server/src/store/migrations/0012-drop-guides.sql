-- Books replaced guides (ADR-0013). Any guide left is dropped with its chunks, and the kind goes
-- from the CHECK. The table is rebuilt as in 0011; migrate() runs this with foreign keys off.
DELETE FROM chunks WHERE source_id IN (SELECT id FROM sources WHERE kind = 'guide');
DELETE FROM sources WHERE kind = 'guide';
CREATE TABLE sources_new (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK(kind IN ('git', 'folder', 'file', 'book')),
  root_path TEXT NOT NULL,
  config_json TEXT NOT NULL DEFAULT '{}',
  last_indexed_at TEXT,
  notebook_id TEXT NOT NULL DEFAULT 'default' REFERENCES notebooks(id)
);
INSERT INTO sources_new (id, kind, root_path, config_json, last_indexed_at, notebook_id)
  SELECT id, kind, root_path, config_json, last_indexed_at, notebook_id FROM sources;
DROP TABLE sources;
ALTER TABLE sources_new RENAME TO sources;
CREATE INDEX idx_sources_notebook_id ON sources(notebook_id);
