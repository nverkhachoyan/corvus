-- Key terms of a book: a short definition and the paragraph that introduces each. One row per
-- term per book; term_key is the term folded for case and accents.
CREATE TABLE book_terms (
  id TEXT PRIMARY KEY,
  notebook_id TEXT NOT NULL REFERENCES notebooks(id) ON DELETE CASCADE,
  book_id TEXT NOT NULL REFERENCES sources(id) ON DELETE CASCADE,
  term TEXT NOT NULL,
  term_key TEXT NOT NULL,
  definition TEXT NOT NULL,
  chapter TEXT NOT NULL,
  file TEXT NOT NULL,
  block TEXT NOT NULL,
  thread_id TEXT REFERENCES threads(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE UNIQUE INDEX idx_book_terms_key ON book_terms(book_id, term_key);
CREATE INDEX idx_book_terms_notebook ON book_terms(notebook_id);
CREATE INDEX idx_book_terms_thread ON book_terms(thread_id);
