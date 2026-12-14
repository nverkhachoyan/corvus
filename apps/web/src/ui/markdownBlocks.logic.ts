const FENCE_OPEN = /^ {0,3}(`{3,}|~{3,})/
// After a blank line, these lines may still belong to the block above (a list or its items).
const CONTINUES_BLOCK = /^(?:[ \t]|[*+-](?:[ \t]|$)|\d{1,9}[.)](?:[ \t]|$))/
// Link and footnote definitions apply to the whole document, and these HTML blocks can span
// blank lines, so text with any of them is parsed in one piece.
const NEEDS_WHOLE_DOCUMENT =
  /^ {0,3}(?:\[[^\]\n]+\]:|<(?:!--|\?|![A-Za-z]|!\[CDATA\[|(?:pre|script|style|textarea)(?:[\s>]|$)))/im

function closesFence(line: string, fence: string): boolean {
  const trimmed = line.trim()
  if (trimmed.length < fence.length) return false
  const char = fence.charAt(0)
  for (const c of trimmed) if (c !== char) return false
  return line.length - line.trimStart().length <= 3
}

/**
 * Splits markdown at blank lines where CommonMark ends every open block, so parsing each piece
 * renders the same elements as parsing the whole text. Joining the pieces with "\n" gives the
 * text back.
 */
export function markdownBlocks(text: string): string[] {
  if (NEEDS_WHOLE_DOCUMENT.test(text)) return [text]
  const lines = text.split('\n')
  const blocks: string[] = []
  let start = 0
  let fence: string | null = null
  let afterBlank = false
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] ?? ''
    if (fence !== null) {
      if (closesFence(line, fence)) fence = null
      continue
    }
    if (line.trim() === '') {
      afterBlank = true
      continue
    }
    if (afterBlank && i > start && !CONTINUES_BLOCK.test(line)) {
      blocks.push(lines.slice(start, i).join('\n'))
      start = i
    }
    afterBlank = false
    const opened = FENCE_OPEN.exec(line)
    if (opened?.[1] && !(opened[1].startsWith('`') && line.slice(opened[0].length).includes('`'))) {
      fence = opened[1]
    }
  }
  blocks.push(lines.slice(start).join('\n'))
  return blocks
}
