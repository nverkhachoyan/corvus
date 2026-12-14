-- One row per free recall of a book section that the agent checked: its verdict, whether the
-- learner looked back at the text while writing, and the gaps in one line. Sections come back
-- for recall on a schedule worked out from these rows.
CREATE TABLE section_recalls (
  id TEXT PRIMARY KEY,
  notebook_id TEXT NOT NULL REFERENCES notebooks(id) ON DELETE CASCADE,
  book_id TEXT NOT NULL REFERENCES sources(id) ON DELETE CASCADE,
  chapter TEXT NOT NULL,
  file TEXT NOT NULL,
  outcome TEXT NOT NULL CHECK(outcome IN ('solid', 'partial', 'shaky')),
  peeked INTEGER NOT NULL DEFAULT 0 CHECK(peeked IN (0, 1)),
  gaps TEXT NOT NULL DEFAULT '',
  thread_id TEXT REFERENCES threads(id) ON DELETE SET NULL,
  recalled_at TEXT NOT NULL
);

CREATE INDEX idx_section_recalls_book ON section_recalls(book_id, file, recalled_at);
