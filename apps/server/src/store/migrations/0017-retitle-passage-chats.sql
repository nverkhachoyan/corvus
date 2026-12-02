-- Chats begun from a Reader passage were titled by their first line, `About \`book:path#b…\``.
-- Title them as the app now does: by the first passage's section and the question.
UPDATE threads
SET title = title_from_text((SELECT m.content FROM messages m
  WHERE m.thread_id = threads.id AND m.role = 'user' ORDER BY m.id LIMIT 1))
WHERE title LIKE 'About `%'
  AND (SELECT m.content FROM messages m
    WHERE m.thread_id = threads.id AND m.role = 'user' ORDER BY m.id LIMIT 1) LIKE 'About `%';
