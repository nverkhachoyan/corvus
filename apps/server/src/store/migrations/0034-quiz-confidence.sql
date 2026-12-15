-- How sure the learner said they were of each quiz answer (JSON array of 'sure' | 'unsure' | 'guess' | null).
ALTER TABLE attempts ADD COLUMN confidence_json TEXT;
