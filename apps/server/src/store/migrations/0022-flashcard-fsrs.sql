-- Per-card FSRS spaced-repetition scheduling state for flashcard decks.
CREATE TABLE flashcard_schedule (
  artifact_id TEXT NOT NULL REFERENCES artifacts(id) ON DELETE CASCADE,
  card_index INTEGER NOT NULL CHECK(card_index >= 0),
  state INTEGER NOT NULL DEFAULT 0 CHECK(state IN (0, 1, 2, 3)),
  due_at TEXT NOT NULL,
  stability REAL NOT NULL DEFAULT 0,
  difficulty REAL NOT NULL DEFAULT 0,
  scheduled_days INTEGER NOT NULL DEFAULT 0,
  learning_steps INTEGER NOT NULL DEFAULT 0,
  reps INTEGER NOT NULL DEFAULT 0,
  lapses INTEGER NOT NULL DEFAULT 0,
  last_review_at TEXT,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (artifact_id, card_index)
);

CREATE INDEX idx_flashcard_schedule_due ON flashcard_schedule(due_at);
