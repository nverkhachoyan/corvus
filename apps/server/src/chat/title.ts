const TITLE_MAX = 60

const PASSAGE = /^About `[^`\n]+` \(([^\n]*)\):(?:\n> [^\n]*)?$/
const TAG_HEADER = /^Tagged `(#[^`\n]+)`:$/
const TOOL_HEADER = /^Using tool `[^`\n]+` \([^\n]*\):$/

// Strips leading passage/tag/tool attachment headers while keeping the first label for the title.
function withoutPassages(text: string): string {
  const parts = text.trim().split(/\n\s*\n/)
  let section: string | null = null
  let i = 0
  for (; i < parts.length; i++) {
    const part = parts[i]?.trim() ?? ''
    const passage = PASSAGE.exec(part)
    if (passage) {
      section ??= (passage[1] ?? '').split(' · ')[0]?.trim() || null
      continue
    }
    const tag = TAG_HEADER.exec(part)
    if (tag) {
      section ??= tag[1] ?? null
      continue
    }
    if (TOOL_HEADER.test(part)) {
      continue
    }
    break
  }
  if (i === 0) return text
  const question = parts.slice(i).join('\n\n').trim()
  if (section && question) return `${section}: ${question}`
  return question || section || text
}

// Also registered in SQLite migrations as `title_from_text()`.
export function titleFromText(text: string): string {
  const line = withoutPassages(text).replace(/\s+/g, ' ').trim()
  if (line.length <= TITLE_MAX) return line
  const head = line.slice(0, TITLE_MAX - 1)
  const space = head.lastIndexOf(' ')
  return `${(space > TITLE_MAX / 2 ? head.slice(0, space) : head).replace(/[\s,.;:]+$/, '')}…`
}
