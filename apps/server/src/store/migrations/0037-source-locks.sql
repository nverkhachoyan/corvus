-- Who holds the write lock on a source, so processes sharing this database (corvus serve, CLI
-- commands) take turns. A row lives only while its holder works on the source.
CREATE TABLE source_locks (
  source_id TEXT PRIMARY KEY,
  token TEXT NOT NULL,
  host TEXT NOT NULL,
  pid INTEGER NOT NULL,
  heartbeat_ms INTEGER NOT NULL
);
