import type { AnnotationDto } from '@corvus/shared/books'
import type { ChatContext } from '../../state/draft.ts'

export const PRESET_TAGS = ['key', 'confused', 'revisit', 'question'] as const

const MARKER = /^<!-- b:([0-9a-f]{6,}) -->$/
const PAGE = /^<!--[\s\S]*?book-page:\s*(\d+)[\s\S]*?-->$/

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

export function cleanQuote(quote: string | null | undefined): string | null {
  const text = quote?.replace(/\s+/g, ' ').trim() ?? ''
  return text || null
}

export function explorePrompt(quote: string | null): string {
  return quote
    ? 'Build an interactive explorer for the selected words in this passage.'
    : 'Build an interactive explorer for this passage.'
}

export function cardPrompt(quote: string | null): string {
  return quote
    ? 'Make a flashcard from the selected words in this passage.'
    : 'Make a flashcard from this passage.'
}

export function editedAnnotation(
  annotations: readonly AnnotationDto[],
  edit: { block: string; quote: string | null; id: string | null },
): AnnotationDto | null {
  if (edit.id) return annotations.find((a) => a.id === edit.id) ?? null
  return annotations.find((a) => a.block === edit.block && a.quote === edit.quote) ?? null
}

export function typedTag(text: string): string {
  return text.trim().replace(/^#+/, '').toLowerCase().replace(/\s+/g, '-')
}

export type SaveStep =
  | { kind: 'create' }
  | { kind: 'update'; id: string }
  | { kind: 'delete'; id: string }
  | { kind: 'none' }

export function saveStep(
  existing: AnnotationDto | null,
  tags: readonly string[],
  note: string,
): SaveStep {
  const empty = tags.length === 0 && note.trim() === ''
  if (!existing) return empty ? { kind: 'none' } : { kind: 'create' }
  return empty ? { kind: 'delete', id: existing.id } : { kind: 'update', id: existing.id }
}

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

export type TextPoint = { piece: number; offset: number }

// Collapses whitespace runs so selections spanning nodes match stored single-line quotes.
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
