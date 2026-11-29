-- Guides Corvus keeps (ADR-0008) are sources of kind 'guide'. SQLite can't alter a CHECK, so
-- the table is rebuilt as in 0006; migrate() runs this with foreign keys off, so chunks keep
-- their rows.
CREATE TABLE sources_new (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK(kind IN ('git', 'folder', 'file', 'guide')),
  root_path TEXT NOT NULL,
  config_json TEXT NOT NULL DEFAULT '{}',
  last_indexed_at TEXT
);
INSERT INTO sources_new (id, kind, root_path, config_json, last_indexed_at)
  SELECT id, kind, root_path, config_json, last_indexed_at FROM sources;
DROP TABLE sources;
ALTER TABLE sources_new RENAME TO sources;
