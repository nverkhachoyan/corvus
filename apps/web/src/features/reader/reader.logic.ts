import type { LineSpan } from '../../state/route.ts'
import { headingSlug } from '../../ui/guideBlocks.logic.ts'

/** Where a ref lands in the Reader, when it names a guide: its contents, or a section's lines. */
export type GuideTarget = { guideId: string; file: string | null; lines: LineSpan | null }

const REF = /^([a-z0-9][a-z0-9-]*):([^#]*)(?:#L([1-9]\d*)(?:-L?([1-9]\d*))?)?$/

export function guideTarget(ref: string, guideIds: ReadonlySet<string>): GuideTarget | null {
  const m = REF.exec(ref.trim())
  if (!m) return null
  const [, guideId, path, start, end] = m
  if (!guideId || !guideIds.has(guideId)) return null
  const file = path?.endsWith('.md') ? path : null
  const lines =
    file && start ? { start: Number(start), end: end ? Number(end) : Number(start) } : null
  return { guideId, file, lines: lines && lines.end >= lines.start ? lines : null }
}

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

/** What the browser remembers of a reader's place in one guide. */
export type GuideProgress = {
  lastFile: string | null
  /** Sections opened at least once, in the order first opened. */
  opened: string[]
  /** Scroll offset per section, in pixels. */
  scroll: Record<string, number>
}

export const EMPTY_PROGRESS: GuideProgress = { lastFile: null, opened: [], scroll: {} }

export function progressKey(guideId: string): string {
  return `corvus.reader.${guideId}`
}

export function parseProgress(raw: string | null): GuideProgress {
  if (!raw) return EMPTY_PROGRESS
  let value: unknown
  try {
    value = JSON.parse(raw)
  } catch {
    return EMPTY_PROGRESS
  }
  if (typeof value !== 'object' || value === null) return EMPTY_PROGRESS
  const lastFile = 'lastFile' in value && typeof value.lastFile === 'string' ? value.lastFile : null
  const opened =
    'opened' in value && Array.isArray(value.opened)
      ? value.opened.filter((f): f is string => typeof f === 'string')
      : []
  const scroll: Record<string, number> = {}
  if ('scroll' in value && typeof value.scroll === 'object' && value.scroll !== null) {
    for (const [file, y] of Object.entries(value.scroll)) {
      if (typeof y === 'number' && Number.isFinite(y) && y >= 0) scroll[file] = y
    }
  }
  return { lastFile, opened, scroll }
}

export function withVisit(progress: GuideProgress, file: string): GuideProgress {
  return {
    ...progress,
    lastFile: file,
    opened: progress.opened.includes(file) ? progress.opened : [...progress.opened, file],
  }
}

export function withScroll(progress: GuideProgress, file: string, y: number): GuideProgress {
  return { ...progress, scroll: { ...progress.scroll, [file]: Math.max(0, Math.round(y)) } }
}

/** Of the elements' starting lines, the one a cited range lands on: the last at or before it. */
export function anchorLine(lines: readonly number[], start: number): number | null {
  let best: number | null = null
  for (const line of lines) {
    if (line <= start && (best === null || line > best)) best = line
  }
  return best ?? (lines.length > 0 ? Math.min(...lines) : null)
}
