-- One row per flashcard rating, with the card's schedule row just before it (NULL when the card
-- was new) so the newest rating of a card can be undone and its history read back.
CREATE TABLE flashcard_reviews (
  id TEXT PRIMARY KEY,
  artifact_id TEXT NOT NULL REFERENCES artifacts(id) ON DELETE CASCADE,
  card_index INTEGER NOT NULL CHECK(card_index >= 0),
  rating TEXT NOT NULL CHECK(rating IN ('again', 'hard', 'good', 'easy')),
  reviewed_at TEXT NOT NULL,
  prior_json TEXT
);

CREATE INDEX idx_flashcard_reviews_card ON flashcard_reviews(artifact_id, card_index);
