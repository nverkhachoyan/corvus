-- The version of each git or folder file the agent last read or wrote in a chat, so write_file
-- can refuse to overwrite text the agent hasn't seen (a newer save, an undo, a git checkout).
CREATE TABLE agent_file_reads (
  thread_id TEXT NOT NULL REFERENCES threads(id) ON DELETE CASCADE,
  source_id TEXT NOT NULL REFERENCES sources(id) ON DELETE CASCADE,
  path TEXT NOT NULL,
  version TEXT NOT NULL,
  seen_at TEXT NOT NULL,
  PRIMARY KEY (thread_id, source_id, path)
);
