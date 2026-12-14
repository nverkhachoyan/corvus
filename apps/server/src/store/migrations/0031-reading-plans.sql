-- A date the learner means to finish a book by; the Reader and Daily review pace the sections
-- not opened yet across the days left.
CREATE TABLE reading_plans (
  book_id TEXT PRIMARY KEY REFERENCES sources(id) ON DELETE CASCADE,
  notebook_id TEXT NOT NULL REFERENCES notebooks(id) ON DELETE CASCADE,
  finish_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX idx_reading_plans_notebook ON reading_plans(notebook_id);

-- When each book section was first opened, so a plan knows how much was read today.
CREATE TABLE section_opens (
  book_id TEXT NOT NULL REFERENCES sources(id) ON DELETE CASCADE,
  file TEXT NOT NULL,
  notebook_id TEXT NOT NULL REFERENCES notebooks(id) ON DELETE CASCADE,
  opened_at TEXT NOT NULL,
  PRIMARY KEY (book_id, file)
);

CREATE INDEX idx_section_opens_notebook ON section_opens(notebook_id);
