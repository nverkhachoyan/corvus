-- M20: the notebook home. A notebook's cover image lives at <data dir>/notebooks/<id>/<file>;
-- the row keeps its file name (cover.png, cover.jpg or cover.webp) and a version that changes
-- with each upload, so its URL busts caches.
ALTER TABLE notebooks ADD COLUMN cover_file TEXT;
ALTER TABLE notebooks ADD COLUMN cover_version TEXT;

-- A short overview of what a notebook's sources cover, written by a model in one complete()
-- call. `basis` is what it was written from (the source ids and each book's version), so a
-- changed basis marks it stale.
CREATE TABLE notebook_overviews (
  notebook_id TEXT PRIMARY KEY REFERENCES notebooks(id) ON DELETE CASCADE,
  text TEXT NOT NULL,
  basis TEXT NOT NULL,
  provider TEXT,
  model TEXT,
  created_at TEXT NOT NULL
);
