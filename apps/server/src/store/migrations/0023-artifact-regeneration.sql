-- Track artifact regenerations so past attempts keep their own revision
-- and regenerated artifacts record when they were last updated.
ALTER TABLE artifacts ADD COLUMN revision INTEGER NOT NULL DEFAULT 1;
ALTER TABLE artifacts ADD COLUMN updated_at TEXT;
ALTER TABLE attempts ADD COLUMN artifact_revision INTEGER NOT NULL DEFAULT 1;
