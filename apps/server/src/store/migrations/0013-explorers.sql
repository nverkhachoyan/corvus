-- Built explorers (ADR-0015): HTML the agent wrote with render_explorer, kept for its chat.
-- html_sha256 joins the browser's render report to the tool call; state_json is the last
-- corvus.saveState(); report_json is the first mount's {status, errors, at}. cites_json holds
-- the checked refs and provenance_json the cited files' versions; kit_version is the kit
-- (/kit/<version>/) it was written against.
CREATE TABLE explorers (
  id TEXT PRIMARY KEY,
  notebook_id TEXT NOT NULL REFERENCES notebooks(id) ON DELETE CASCADE,
  thread_id TEXT REFERENCES threads(id) ON DELETE SET NULL,
  html_sha256 TEXT NOT NULL,
  title TEXT NOT NULL,
  caption TEXT NOT NULL,
  html TEXT NOT NULL,
  cites_json TEXT NOT NULL DEFAULT '[]',
  provenance_json TEXT NOT NULL DEFAULT '[]',
  kit_version TEXT NOT NULL DEFAULT 'v1',
  replaces TEXT REFERENCES explorers(id) ON DELETE SET NULL,
  state_json TEXT,
  report_json TEXT,
  model TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX idx_explorers_thread ON explorers(thread_id, html_sha256);
