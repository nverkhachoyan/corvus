const TITLE_MAX = 60

/**
 * A chat title from its first message (or the quiz or deck its first turn saved): one line, cut
 * on a word boundary with an ellipsis. Migrations can call it in SQL as `title_from_text()`.
 */
export function titleFromText(text: string): string {
  const line = text.replace(/\s+/g, ' ').trim()
  if (line.length <= TITLE_MAX) return line
  const head = line.slice(0, TITLE_MAX - 1)
  const space = head.lastIndexOf(' ')
  return `${(space > TITLE_MAX / 2 ? head.slice(0, space) : head).replace(/[\s,.;:]+$/, '')}…`
}
