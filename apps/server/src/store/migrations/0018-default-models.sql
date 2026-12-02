-- M19: a global default model and a per-notebook override. Each is a model choice as JSON:
-- {"provider": "...", "model": "...", "effort": "...", "fastMode": false}. Nothing is set at
-- first, which resolves as before: the first installed provider.
CREATE TABLE settings (
  key TEXT PRIMARY KEY,
  value_json TEXT NOT NULL
);
ALTER TABLE notebooks ADD COLUMN default_model_json TEXT;
