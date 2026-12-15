import { type BookChapterDto, type BookTermDto, isConfirmingTerm } from '@corvus/shared/books'
import { foldText } from '../../lib/textMatch.ts'
import type { TextPoint } from './annotate.logic.ts'

/** The most sections one "find key terms" request attaches, so a long chapter goes in rounds. */
const TERM_ROUND = 8

export type TermSpan = { id: string; start: TextPoint; end: TextPoint }

const WORD = /[\p{L}\p{N}]/u

function wordAt(text: string, at: number): boolean {
  const cp = text.codePointAt(at)
  return cp !== undefined && WORD.test(String.fromCodePoint(cp))
}

function wordBefore(text: string, at: number): boolean {
  const ch = Array.from(text.slice(Math.max(0, at - 2), at)).at(-1)
  return ch !== undefined && WORD.test(ch)
}

/**
 * The first use of each term across the text pieces: whole words, case and accents aside, with a
 * plural "s" or "es". Where two overlap, the longer term wins ("page fault" over "page").
 */
export function termSpans(
  pieces: readonly string[],
  terms: readonly Pick<BookTermDto, 'id' | 'term'>[],
): TermSpan[] {
  let flat = ''
  const starts: TextPoint[] = []
  const ends: TextPoint[] = []
  for (const [piece, text] of pieces.entries()) {
    let offset = 0
    for (const ch of text) {
      const at = offset
      offset += ch.length
      const space = /\s/.test(ch)
      if (space && (flat === '' || flat.endsWith(' '))) continue
      const folded = space ? ' ' : foldText(ch)
      for (const unit of folded.split('')) {
        flat += unit
        starts.push({ piece, offset: at })
        ends.push({ piece, offset })
      }
    }
  }
  const needles = terms
    .map((t) => ({ id: t.id, needle: foldText(t.term).replace(/\s+/g, ' ').trim() }))
    .filter((t) => t.needle.length >= 2)
    .sort((a, b) => b.needle.length - a.needle.length)
  const claimed: [number, number][] = []
  const spans: TermSpan[] = []
  for (const { id, needle } of needles) {
    const wordy = { first: wordAt(needle, 0), last: wordBefore(needle, needle.length) }
    for (let at = flat.indexOf(needle); at >= 0; at = flat.indexOf(needle, at + 1)) {
      if (wordy.first && wordBefore(flat, at)) continue
      let end = at + needle.length
      if (wordy.last) {
        if (flat.startsWith('es', end) && !wordAt(flat, end + 2)) end += 2
        else if (flat[end] === 's' && !wordAt(flat, end + 1)) end += 1
        else if (wordAt(flat, end)) continue
      }
      if (claimed.some(([s, e]) => at < e && s < end)) continue
      const start = starts[at]
      const last = ends[end - 1]
      if (!start || !last) continue
      claimed.push([at, end])
      spans.push({ id, start, end: last })
      break
    }
  }
  return spans.sort((a, b) => a.start.piece - b.start.piece || a.start.offset - b.start.offset)
}

export function chapterTerms(
  terms: readonly BookTermDto[],
  chapter: Pick<BookChapterDto, 'id'>,
): BookTermDto[] {
  return terms.filter((t) => t.chapter === chapter.id)
}

export function termRef(bookId: string, term: Pick<BookTermDto, 'file' | 'block'>): string {
  return `${bookId}:${term.file}#${term.block}`
}

export function termsSentence(count: number): string {
  if (count === 0) return 'No key terms from this chapter yet.'
  return count === 1 ? '1 key term from this chapter.' : `${count} key terms from this chapter.`
}

/** Asks for the chapter's key terms, attaching sections with none saved first, a round at a time. */
export function findTermsPrompt(
  chapter: Pick<BookChapterDto, 'title' | 'sections'>,
  saved: readonly Pick<BookTermDto, 'term' | 'file'>[],
): { text: string; files: readonly string[] } {
  const covered = new Set(saved.map((t) => t.file))
  const files = chapter.sections.map((s) => s.file)
  const ordered = [...files.filter((f) => !covered.has(f)), ...files.filter((f) => covered.has(f))]
  const round = ordered.slice(0, TERM_ROUND)
  const left = files.length - round.length
  const lines = [`Find the key terms in ${chapter.title}.`]
  if (saved.length > 0) lines.push(`Already saved: ${saved.map((t) => t.term).join(', ')}.`)
  if (left > 0) lines.push(`(${left} more sections after these; I'll ask again.)`)
  return { text: lines.join('\n'), files: files.filter((f) => round.includes(f)) }
}

export function termCardsPrompt(bookId: string, terms: readonly BookTermDto[]): string {
  return [
    'Make flashcards from these key terms:',
    ...terms.map((t, i) => `${i + 1}. ${t.term}: ${t.definition} (${termRef(bookId, t)})`),
  ].join('\n')
}

/**
 * A line under a term's definition when the learner muddled or missed it last time, or knew it
 * last time after slipping before.
 */
export function shakyNote(term: Pick<BookTermDto, 'grasp'>): string | null {
  const grasp = term.grasp
  if (!grasp) return null
  if (isConfirmingTerm(term))
    return 'You knew it when last tested, after slipping before. It comes back to check it stuck.'
  if (grasp.last === 'knew') return null
  const how = grasp.last === 'missed' ? 'couldn’t name it' : 'muddled it'
  const often = grasp.slipped > 1 ? ` (${grasp.slipped} of ${grasp.tested} times)` : ''
  return `You ${how} when last tested${often}.`
}
