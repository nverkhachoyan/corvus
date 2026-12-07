import type { AnnotationDto } from '@corvus/shared/books'
import type { ChatContext } from '../../state/draft.ts'

/** The tags one tap puts on a paragraph. */
export const PRESET_TAGS = ['key', 'confused', 'revisit', 'question'] as const

const MARKER = /^<!-- b:([0-9a-f]{6,}) -->$/
const PAGE = /^<!--[\s\S]*?book-page:\s*(\d+)[\s\S]*?-->$/

/**
 * Each block's printed page, from the page markers before it. `start` is the page the file opens
 * on: a section often starts partway down a page whose marker is in the file before.
 */
export function blockBookPages(text: string, start: number | null = null): Map<string, number> {
  const pages = new Map<string, number>()
  let page = start
  for (const line of text.split('\n')) {
    const marked = PAGE.exec(line.trim())?.[1]
    if (marked) {
      page = Number(marked)
      continue
    }
    const id = MARKER.exec(line)?.[1]
    if (id && page !== null) pages.set(`b${id}`, page)
  }
  return pages
}

/** A passage handed to the chat: `Disks · p. 248 · ¶ b5d20aa`, with the words selected in it. */
export function passageContext(
  ref: string,
  section: string,
  page: number | undefined,
  block: string,
  quote: string | null,
): ChatContext {
  const label = [section, page === undefined ? null : `p. ${page}`, `¶ ${block}`]
    .filter((part) => part !== null)
    .join(' · ')
  return { ref, label, quote: cleanQuote(quote) }
}

/** Selected words as kept: one line, trimmed, null when there are none. */
export function cleanQuote(quote: string | null | undefined): string | null {
  const text = quote?.replace(/\s+/g, ' ').trim() ?? ''
  return text || null
}

/** What the chat is asked when you explore a passage. */
export function explorePrompt(quote: string | null): string {
  return quote
    ? 'Build an interactive explorer for the selected words in this passage.'
    : 'Build an interactive explorer for this passage.'
}

/**
 * The mark the editor opens on for a block: the one it was opened from, else the block's mark on
 * the same words, else none (a new one).
 */
export function editedAnnotation(
  annotations: readonly AnnotationDto[],
  edit: { block: string; quote: string | null; id: string | null },
): AnnotationDto | null {
  if (edit.id) return annotations.find((a) => a.id === edit.id) ?? null
  return annotations.find((a) => a.block === edit.block && a.quote === edit.quote) ?? null
}

/** A typed tag as stored: lower case, no `#`, words joined by dashes. */
export function typedTag(text: string): string {
  return text.trim().replace(/^#+/, '').toLowerCase().replace(/\s+/g, '-')
}

export type SaveStep =
  | { kind: 'create' }
  | { kind: 'update'; id: string }
  | { kind: 'delete'; id: string }
  | { kind: 'none' }

/** What saving the editor does: a mark left with no tag and no note is removed. */
export function saveStep(
  existing: AnnotationDto | null,
  tags: readonly string[],
  note: string,
): SaveStep {
  const empty = tags.length === 0 && note.trim() === ''
  if (!existing) return empty ? { kind: 'none' } : { kind: 'create' }
  return empty ? { kind: 'delete', id: existing.id } : { kind: 'update', id: existing.id }
}

/** A section's marks by block, in the order they were listed. */
export function annotationsByBlock(
  annotations: readonly AnnotationDto[],
  file: string,
): Map<string, AnnotationDto[]> {
  const map = new Map<string, AnnotationDto[]>()
  for (const a of annotations) {
    if (a.path !== file) continue
    map.set(a.block, [...(map.get(a.block) ?? []), a])
  }
  return map
}

/** A place in a list of text pieces: the piece, and the offset in it. */
export type TextPoint = { piece: number; offset: number }

/**
 * Where words appear in text split into pieces (a block's text nodes), matching runs of
 * whitespace loosely, as a selection's words are kept on one line. Null when they don't.
 */
export function quoteSpan(
  pieces: readonly string[],
  quote: string,
): { start: TextPoint; end: TextPoint } | null {
  const wanted = cleanQuote(quote)
  if (!wanted) return null
  let flat = ''
  const points: TextPoint[] = []
  for (const [piece, text] of pieces.entries()) {
    for (let offset = 0; offset < text.length; offset++) {
      const ch = text[offset] ?? ''
      const space = /\s/.test(ch)
      if (space && (flat === '' || flat.endsWith(' '))) continue
      flat += space ? ' ' : ch
      points.push({ piece, offset })
    }
  }
  const at = flat.indexOf(wanted)
  if (at < 0) return null
  const start = points[at]
  const last = points[at + wanted.length - 1]
  if (!start || !last) return null
  return { start, end: { piece: last.piece, offset: last.offset + 1 } }
}
