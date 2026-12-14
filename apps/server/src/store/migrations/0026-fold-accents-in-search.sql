-- Fold accents so `cafe` finds `café`. Rebuilt from the chunks table; the triggers write here by name.
DROP TABLE chunks_fts;

CREATE VIRTUAL TABLE chunks_fts USING fts5(
  text,
  path,
  heading,
  content='chunks',
  content_rowid='id',
  tokenize='trigram remove_diacritics 1'
);

INSERT INTO chunks_fts(chunks_fts) VALUES ('rebuild');
