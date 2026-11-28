ALTER TABLE threads ADD COLUMN provider TEXT;
ALTER TABLE threads ADD COLUMN provider_session TEXT;
ALTER TABLE threads ADD COLUMN last_seen_json TEXT NOT NULL DEFAULT '{}';
ALTER TABLE messages ADD COLUMN events_json TEXT;
