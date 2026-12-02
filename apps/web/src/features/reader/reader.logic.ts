import { headingSlug } from '../../ui/markdown.logic.ts'

/** `p. 253` or `pp. 253–257`. */
export function pagesLabel(pages: string): string {
  return /[–-]|,/.test(pages) ? `pp. ${pages}` : `p. ${pages}`
}

export type SectionHeading = { level: 2 | 3; text: string; slug: string }

/** Markdown inline syntax to the text a reader sees: `**a** [b](c) \`d\`` -> `a b d`. */
function plainInline(text: string): string {
  return text
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/`([^`]*)`/g, '$1')
    .replace(/(\*\*|__|\*|_)(.+?)\1/g, '$2')
    .trim()
}

/** A section's `##` and `###` headings, outside code, for its "On this page" list. */
export function sectionHeadings(markdown: string): SectionHeading[] {
  const headings: SectionHeading[] = []
  let fence: string | null = null
  for (const line of markdown.split('\n')) {
    const open = /^\s*(`{3,}|~{3,})/.exec(line)?.[1]
    if (fence) {
      if (open?.startsWith(fence)) fence = null
      continue
    }
    if (open) {
      fence = open
      continue
    }
    const m = /^(#{2,3})\s+(.+?)\s*#*\s*$/.exec(line)
    if (m?.[1] && m[2]) {
      const text = plainInline(m[2])
      headings.push({ level: m[1].length === 2 ? 2 : 3, text, slug: headingSlug(text) })
    }
  }
  return headings
}

/** Of blocks in page order with their bottom edges, the first still showing below `top`. */
export function topBlockId(
  blocks: readonly { id: string; bottom: number }[],
  top: number,
): string | null {
  return blocks.find((b) => b.bottom > top)?.id ?? null
}

/** Of the elements' starting lines, the one a cited range lands on: the last at or before it. */
export function anchorLine(lines: readonly number[], start: number): number | null {
  let best: number | null = null
  for (const line of lines) {
    if (line <= start && (best === null || line > best)) best = line
  }
  return best ?? (lines.length > 0 ? Math.min(...lines) : null)
}

/**
 * Of headings at these offsets from the top of the scroll view, the one being read: the last
 * that has reached the reading line. -1 while the reader is still above the first.
 */
export function currentHeading(tops: readonly number[], readingLine: number): number {
  let current = -1
  for (const [i, top] of tops.entries()) {
    if (top <= readingLine) current = i
    else break
  }
  return current
}
