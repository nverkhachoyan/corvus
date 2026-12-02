-- Books from PDFs (ADR-0016). What the extractor's checks raised, the user's fixes and the
-- agent pass's edits. Kept in the database, not the book, so closing a flag doesn't rewrite it.

-- A check that failed on a block (or a page). block_hash is the block's text when flagged, so
-- a flag on a block that has changed since reads as stale.
CREATE TABLE book_flags (
  id TEXT PRIMARY KEY,
  book_id TEXT NOT NULL REFERENCES sources(id) ON DELETE CASCADE,
  chapter TEXT NOT NULL,
  block_id TEXT,
  block_hash TEXT,
  kind TEXT NOT NULL,
  reason TEXT NOT NULL,
  -- 1-based page of the PDF, and its image inside the book (flags/chNN/page-NNN.png).
  pdf_page INTEGER NOT NULL,
  image TEXT,
  status TEXT NOT NULL DEFAULT 'open' CHECK(status IN ('open', 'accepted', 'fixed')),
  created_at TEXT NOT NULL,
  resolved_at TEXT
);
CREATE INDEX idx_book_flags_book ON book_flags(book_id, chapter, status);

-- A person's fix to a block: the extracted text it replaces and the new text. Applied as
-- --replace applies a chapter, and replayed on every re-extraction of that chapter.
CREATE TABLE book_overrides (
  id TEXT PRIMARY KEY,
  book_id TEXT NOT NULL REFERENCES sources(id) ON DELETE CASCADE,
  chapter TEXT NOT NULL,
  block_id TEXT NOT NULL,
  pdf_page INTEGER,
  old_text TEXT NOT NULL,
  new_text TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX idx_book_overrides_book ON book_overrides(book_id, chapter);

-- The agent pass's edits to a page's Markdown: accepted ones are replayed on re-extraction
-- without calling the agent; refused ones are listed with the wording check's reason.
CREATE TABLE book_edits (
  id TEXT PRIMARY KEY,
  book_id TEXT NOT NULL REFERENCES sources(id) ON DELETE CASCADE,
  chapter TEXT NOT NULL,
  pdf_page INTEGER NOT NULL,
  provider TEXT NOT NULL,
  model TEXT,
  status TEXT NOT NULL CHECK(status IN ('accepted', 'refused')),
  reason TEXT,
  old_text TEXT NOT NULL,
  new_text TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX idx_book_edits_book ON book_edits(book_id, chapter, pdf_page);
