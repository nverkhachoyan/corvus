-- Warm-up questions the agent asked about a book section for the learner to guess at before
-- reading it. The newest row of a section is the one the Reader shows.
CREATE TABLE section_warmups (
  id TEXT PRIMARY KEY,
  notebook_id TEXT NOT NULL REFERENCES notebooks(id) ON DELETE CASCADE,
  book_id TEXT NOT NULL REFERENCES sources(id) ON DELETE CASCADE,
  chapter TEXT NOT NULL,
  file TEXT NOT NULL,
  questions TEXT NOT NULL,
  thread_id TEXT REFERENCES threads(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL
);

CREATE INDEX idx_section_warmups_book ON section_warmups(book_id, file, created_at);
CREATE INDEX idx_section_warmups_notebook ON section_warmups(notebook_id);
CREATE INDEX idx_section_warmups_thread ON section_warmups(thread_id);
