-- Times each key term was known in a row since it last slipped, so a term known once after a slip
-- is checked again before it counts as settled. Terms last known start at one.
ALTER TABLE book_terms ADD COLUMN known_streak INTEGER NOT NULL DEFAULT 0;
UPDATE book_terms SET known_streak = 1 WHERE grasp = 'knew';
