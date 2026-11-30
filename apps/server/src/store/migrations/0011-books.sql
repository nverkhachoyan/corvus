-- Books (ADR-0013) are sources of kind 'book'; 'guide' stays until the guide is removed.
-- SQLite can't alter a CHECK, so the table is rebuilt as in 0009, keeping 0010's notebook
-- column. migrate() runs this with foreign keys off, so chunks keep their rows.
CREATE TABLE sources_new (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK(kind IN ('git', 'folder', 'file', 'guide', 'book')),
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

-- Corvus's additions to a book, hung from one of its blocks. Never written into the book.
CREATE TABLE asides (
  id TEXT PRIMARY KEY,
  notebook_id TEXT NOT NULL REFERENCES notebooks(id) ON DELETE CASCADE,
  book_id TEXT NOT NULL REFERENCES sources(id) ON DELETE CASCADE,
  block_id TEXT NOT NULL,
  scope TEXT NOT NULL CHECK(scope IN ('paragraph', 'section', 'chapter')),
  kind TEXT NOT NULL CHECK(kind IN ('explain', 'update')),
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  -- [{ref, hash}]: each cited book block with its text hash when the aside was written.
  cites_json TEXT NOT NULL DEFAULT '[]',
  -- [{title, url, by?}]
  outside_json TEXT NOT NULL DEFAULT '[]',
  -- {name, preset, sentence} or null
  explorer_json TEXT,
  created_at TEXT NOT NULL,
  created_by TEXT NOT NULL
);
CREATE INDEX idx_asides_book_id ON asides(book_id, block_id);
