const TITLE_MAX = 60

const PASSAGE = /^About `[^`\n]+` \(([^\n]*)\):(?:\n> [^\n]*)?$/

/**
 * A message with passages from the Reader opens with one paragraph per passage, `About \`ref\`
 * (Disks · p. 249 · ¶ b1a2b3):` and maybe a quoted line. The title is the first passage's
 * section, then the question after them (`Disks: Why sectors?`), so chats on different passages
 * that ask the same thing still tell apart.
 */
function withoutPassages(text: string): string {
  const parts = text.trim().split(/\n\s*\n/)
  let section: string | null = null
  let i = 0
  for (; i < parts.length; i++) {
    const passage = PASSAGE.exec(parts[i]?.trim() ?? '')
    if (!passage) break
    section ??= (passage[1] ?? '').split(' · ')[0]?.trim() || null
  }
  if (i === 0) return text
  const question = parts.slice(i).join('\n\n').trim()
  if (section && question) return `${section}: ${question}`
  return question || section || text
}

/**
 * A chat title from its first message (or the quiz or deck its first turn saved): one line, cut
 * on a word boundary with an ellipsis. Migrations can call it in SQL as `title_from_text()`.
 */
export function titleFromText(text: string): string {
  const line = withoutPassages(text).replace(/\s+/g, ' ').trim()
  if (line.length <= TITLE_MAX) return line
  const head = line.slice(0, TITLE_MAX - 1)
  const space = head.lastIndexOf(' ')
  return `${(space > TITLE_MAX / 2 ? head.slice(0, space) : head).replace(/[\s,.;:]+$/, '')}…`
}
