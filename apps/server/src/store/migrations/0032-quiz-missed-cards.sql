-- Missed quiz questions the learner turned into flashcards, and the one deck per quiz they went to,
-- so a question isn't added twice and later misses join the same deck.
CREATE TABLE quiz_missed_cards (
  quiz_id TEXT NOT NULL REFERENCES artifacts(id) ON DELETE CASCADE,
  quiz_revision INTEGER NOT NULL,
  question_index INTEGER NOT NULL,
  deck_id TEXT NOT NULL REFERENCES artifacts(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  PRIMARY KEY (quiz_id, quiz_revision, question_index)
);

CREATE INDEX idx_quiz_missed_cards_deck ON quiz_missed_cards(deck_id);
