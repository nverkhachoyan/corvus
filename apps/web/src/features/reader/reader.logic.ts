import { headingSlug } from '../../ui/markdown.logic.ts'

export function pagesLabel(pages: string): string {
  return /[–-]|,/.test(pages) ? `pp. ${pages}` : `p. ${pages}`
}

export type SectionHeading = { level: 2 | 3; text: string; slug: string }

function plainInline(text: string): string {
  return text
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/`([^`]*)`/g, '$1')
    .replace(/(\*\*|__|\*|_)(.+?)\1/g, '$2')
    .trim()
}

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

export function topBlockId(
  blocks: readonly { id: string; bottom: number }[],
  top: number,
): string | null {
  return blocks.find((b) => b.bottom > top)?.id ?? null
}

export function anchorLine(lines: readonly number[], start: number): number | null {
  let best: number | null = null
  for (const line of lines) {
    if (line <= start && (best === null || line > best)) best = line
  }
  return best ?? (lines.length > 0 ? Math.min(...lines) : null)
}

export function currentHeading(tops: readonly number[], readingLine: number): number {
  let current = -1
  for (const [i, top] of tops.entries()) {
    if (top <= readingLine) current = i
    else break
  }
  return current
}
