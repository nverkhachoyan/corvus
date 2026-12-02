-- The learner's own marks on a book (M16): tags and a note on one block, with the block's text
-- hash when it was written (so a changed passage shows as stale) and an optional quote, the
-- words selected inside the block.
CREATE TABLE annotations (
  id TEXT PRIMARY KEY,
  notebook_id TEXT NOT NULL REFERENCES notebooks(id) ON DELETE CASCADE,
  source_id TEXT NOT NULL REFERENCES sources(id) ON DELETE CASCADE,
  path TEXT NOT NULL,
  block_id TEXT NOT NULL,
  block_hash TEXT NOT NULL,
  quote TEXT,
  -- ["confused", "revisit"]
  tags_json TEXT NOT NULL DEFAULT '[]',
  note TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX idx_annotations_place ON annotations(notebook_id, source_id, path);
CREATE INDEX idx_annotations_block ON annotations(source_id, block_id);

-- Where the learner is in each chapter of a book, kept on the server so every device resumes
-- at the same place: the last section opened, its top visible block, each section's scroll
-- offset ({file: y}) and the sections opened so far.
CREATE TABLE reading_progress (
  notebook_id TEXT NOT NULL REFERENCES notebooks(id) ON DELETE CASCADE,
  book_id TEXT NOT NULL REFERENCES sources(id) ON DELETE CASCADE,
  chapter TEXT NOT NULL,
  section TEXT,
  block_id TEXT,
  scroll_json TEXT NOT NULL DEFAULT '{}',
  visited_json TEXT NOT NULL DEFAULT '[]',
  updated_at TEXT NOT NULL,
  PRIMARY KEY (book_id, chapter)
);
