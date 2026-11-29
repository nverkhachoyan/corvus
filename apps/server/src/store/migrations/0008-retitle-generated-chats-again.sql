-- 0007 again. Its first draft (an exact title match) ran on one database before it was fixed to
-- also match titles cut the older way. Running the final version again changes nothing where it
-- already ran.
WITH first_turn AS (
  SELECT
    t.id AS thread_id,
    (SELECT m.content FROM messages m
      WHERE m.thread_id = t.id AND m.role = 'user' ORDER BY m.id LIMIT 1) AS first_message,
    (SELECT a.title FROM artifacts a
      WHERE a.thread_id = t.id
        AND a.created_at < COALESCE(
          (SELECT m.created_at FROM messages m
            WHERE m.thread_id = t.id AND m.role = 'user' ORDER BY m.id LIMIT 1 OFFSET 1),
          '9999')
      ORDER BY a.created_at, a.id LIMIT 1) AS artifact_title
  FROM threads t
)
UPDATE threads
SET title = title_from_text((SELECT artifact_title FROM first_turn WHERE thread_id = threads.id))
WHERE id IN (
  SELECT thread_id FROM first_turn
  WHERE artifact_title IS NOT NULL
    AND first_message IS NOT NULL
    AND length(threads.title) > 0
    AND (
      threads.title = title_from_text(first_message)
      OR instr(first_message, rtrim(threads.title, '…')) = 1
    )
);
