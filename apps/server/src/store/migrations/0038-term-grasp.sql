-- How the learner did the last times each key term was tested (a drill or a recall check).
ALTER TABLE book_terms ADD COLUMN grasp TEXT CHECK (grasp IN ('knew', 'muddled', 'missed'));
ALTER TABLE book_terms ADD COLUMN tested_count INTEGER NOT NULL DEFAULT 0;
ALTER TABLE book_terms ADD COLUMN slipped_count INTEGER NOT NULL DEFAULT 0;
ALTER TABLE book_terms ADD COLUMN tested_at TEXT;
