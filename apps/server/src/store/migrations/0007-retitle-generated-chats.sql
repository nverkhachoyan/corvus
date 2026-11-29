-- Chats whose first turn saved a quiz or deck take its title (since 2026-11-28). Retitle the
-- older ones still named after their first message, e.g. "Make a flashcard deck on sysprog:…".
-- A chat counts as still auto-titled when its title is the start of its first message (titles
-- from before that day were cut at 60 characters with no ellipsis) or is that message titled
-- as the app does now. A chat renamed by hand matches neither and is left alone.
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
