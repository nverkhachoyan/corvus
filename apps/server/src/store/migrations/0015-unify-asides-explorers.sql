-- The hard-coded explorer catalog is gone (M15). An aside now mounts a built explorer by id
-- (ADR-0015) instead of a catalog name and preset, and may name the chat it was pinned from.
-- Asides that only mounted a catalog explorer go with the catalog.
DELETE FROM asides WHERE explorer_json IS NOT NULL;
ALTER TABLE asides DROP COLUMN explorer_json;
ALTER TABLE asides ADD COLUMN explorer_id TEXT REFERENCES explorers(id) ON DELETE SET NULL;
ALTER TABLE asides ADD COLUMN source_thread_id TEXT REFERENCES threads(id) ON DELETE SET NULL;
CREATE INDEX idx_asides_explorer_id ON asides(explorer_id);
