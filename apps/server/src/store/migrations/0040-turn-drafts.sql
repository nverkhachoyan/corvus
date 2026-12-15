-- What a running chat turn has streamed so far, owned by the process running it, so an answer
-- cut off by a crash comes back as a stopped answer instead of being lost.
CREATE TABLE turn_drafts (
  id TEXT PRIMARY KEY,
  thread_id TEXT NOT NULL REFERENCES threads(id) ON DELETE CASCADE,
  token TEXT NOT NULL,
  host TEXT NOT NULL,
  pid INTEGER NOT NULL,
  heartbeat_ms INTEGER NOT NULL,
  content TEXT NOT NULL,
  events_json TEXT,
  model TEXT,
  effort TEXT,
  fast_mode INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL
);

CREATE INDEX idx_turn_drafts_thread ON turn_drafts(thread_id);
