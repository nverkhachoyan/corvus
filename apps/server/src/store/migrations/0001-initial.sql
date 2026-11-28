CREATE TABLE sources (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK(kind IN ('git', 'folder')),
  root_path TEXT NOT NULL,
  config_json TEXT NOT NULL DEFAULT '{}',
  last_indexed_at TEXT
);

CREATE TABLE chunks (
  id INTEGER PRIMARY KEY,
  source_id TEXT NOT NULL REFERENCES sources(id) ON DELETE CASCADE,
  path TEXT NOT NULL,
  start_line INTEGER NOT NULL,
  end_line INTEGER NOT NULL,
  version TEXT NOT NULL,
  role TEXT NOT NULL,
  heading TEXT,
  text TEXT NOT NULL
);

CREATE INDEX idx_chunks_source_id_path ON chunks(source_id, path);

CREATE VIRTUAL TABLE chunks_fts USING fts5(
  text,
  path,
  heading,
  content='chunks',
  content_rowid='id',
  tokenize='trigram'
);

CREATE TRIGGER chunks_ai AFTER INSERT ON chunks BEGIN
  INSERT INTO chunks_fts(rowid, text, path, heading)
  VALUES (new.id, new.text, new.path, new.heading);
END;

CREATE TRIGGER chunks_ad AFTER DELETE ON chunks BEGIN
  INSERT INTO chunks_fts(chunks_fts, rowid, text, path, heading)
  VALUES ('delete', old.id, old.text, old.path, old.heading);
END;

CREATE TRIGGER chunks_au AFTER UPDATE ON chunks BEGIN
  INSERT INTO chunks_fts(chunks_fts, rowid, text, path, heading)
  VALUES ('delete', old.id, old.text, old.path, old.heading);
  INSERT INTO chunks_fts(rowid, text, path, heading)
  VALUES (new.id, new.text, new.path, new.heading);
END;

CREATE TABLE threads (
  id TEXT PRIMARY KEY,
  title TEXT,
  created_at TEXT NOT NULL,
  last_seen_sha TEXT
);

CREATE TABLE messages (
  id INTEGER PRIMARY KEY,
  thread_id TEXT NOT NULL REFERENCES threads(id) ON DELETE CASCADE,
  role TEXT NOT NULL,
  content TEXT NOT NULL,
  tool_calls_json TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE artifacts (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK(kind IN ('quiz', 'flashcards')),
  title TEXT NOT NULL,
  scope_json TEXT NOT NULL,
  payload_json TEXT NOT NULL,
  model TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE provenance (
  artifact_id TEXT NOT NULL REFERENCES artifacts(id) ON DELETE CASCADE,
  source_id TEXT NOT NULL,
  path TEXT NOT NULL,
  version TEXT NOT NULL,
  PRIMARY KEY(artifact_id, source_id, path)
);

CREATE TABLE attempts (
  id INTEGER PRIMARY KEY,
  artifact_id TEXT NOT NULL REFERENCES artifacts(id) ON DELETE CASCADE,
  answers_json TEXT NOT NULL,
  score REAL,
  created_at TEXT NOT NULL
);
