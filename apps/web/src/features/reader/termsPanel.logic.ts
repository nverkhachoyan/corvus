import {
  type BookChapterDto,
  type BookSectionDto,
  type BookTermDto,
  type DueTermDto,
  isConfirmingTerm,
  isShakyTerm,
} from '@corvus/shared/books'
import { foldText, includesFolded } from '../../lib/textMatch.ts'
import { termRef } from './keyTerms.logic.ts'

/** The most terms one drill asks about, so a long glossary goes in rounds. */
export const DRILL_SIZE = 20

type GlossaryTerm = BookTermDto & { section: string | null }

export type GlossaryGroup = {
  chapter: string
  title: string
  current: boolean
  terms: GlossaryTerm[]
}

/**
 * The book's key terms that match the filter, grouped by chapter in book order with the chapter
 * being read first, alphabetical within a chapter. Terms from a chapter the book no longer has
 * come last under their chapter id.
 */
type GlossaryChapter = Pick<BookChapterDto, 'id' | 'title'> & {
  sections: readonly Pick<BookSectionDto, 'file' | 'title'>[]
}

export function glossaryGroups(
  book: { chapters: readonly GlossaryChapter[] },
  terms: readonly BookTermDto[],
  filter: string,
  currentChapter: string | null,
  onlyShaky = false,
): GlossaryGroup[] {
  const needle = filter.trim()
  const shown = terms.filter(
    (t) =>
      (!onlyShaky || isShakyTerm(t)) &&
      (!needle || includesFolded(t.term, needle) || includesFolded(t.definition, needle)),
  )
  const byChapter = new Map<string, BookTermDto[]>()
  for (const t of shown) byChapter.set(t.chapter, [...(byChapter.get(t.chapter) ?? []), t])

  const groups: GlossaryGroup[] = []
  for (const chapter of book.chapters) {
    const inChapter = byChapter.get(chapter.id)
    if (!inChapter) continue
    byChapter.delete(chapter.id)
    const sections = new Map(chapter.sections.map((s) => [s.file, s.title]))
    groups.push({
      chapter: chapter.id,
      title: chapter.title,
      current: chapter.id === currentChapter,
      terms: alphabetical(inChapter).map((t) => ({ ...t, section: sections.get(t.file) ?? null })),
    })
  }
  for (const [chapter, inChapter] of byChapter) {
    groups.push({
      chapter,
      title: chapter,
      current: false,
      terms: alphabetical(inChapter).map((t) => ({ ...t, section: null })),
    })
  }
  const current = groups.findIndex((g) => g.current)
  if (current > 0) groups.unshift(...groups.splice(current, 1))
  return groups
}

function alphabetical(terms: readonly BookTermDto[]): BookTermDto[] {
  return [...terms].sort((a, b) => foldText(a.term).localeCompare(foldText(b.term)))
}

export function glossaryCount(total: number, shown: number, filtered: boolean): string {
  if (filtered) return `${shown} of ${total} key terms`
  return total === 1 ? '1 key term in this book' : `${total} key terms in this book`
}

/** What the learner sees beside a term they muddled or missed when it was last tested. */
export function shakyLabel(term: Pick<BookTermDto, 'grasp'>): string | null {
  if (!isShakyTerm(term)) return null
  return term.grasp?.last === 'missed' ? 'Missed last time' : 'Muddled last time'
}

/** What the learner sees beside a term known since it slipped, while it comes back to check it stuck. */
export function confirmingLabel(term: Pick<BookTermDto, 'grasp'>): string | null {
  return isConfirmingTerm(term) ? 'Checking it stuck' : null
}

/** Shaky terms first (missed before muddled), then ones checking they stuck, untested, known. */
function drillOrder<T extends Pick<BookTermDto, 'grasp'>>(terms: readonly T[]): T[] {
  const rank = (t: T) => {
    if (!t.grasp) return 3
    if (t.grasp.last === 'missed') return 0
    if (t.grasp.last === 'muddled') return 1
    return isConfirmingTerm(t) ? 2 : 4
  }
  return [...terms].sort((a, b) => rank(a) - rank(b))
}

type DrillTerm = Pick<BookTermDto, 'term' | 'definition' | 'file' | 'block' | 'grasp'> & {
  bookId: string
}

function drillPromptText(round: readonly DrillTerm[], left: number): string {
  const lines = [
    'Test me on these key terms.',
    'Give me one definition at a time in your own words, without the term or an obvious giveaway, in a mixed order. I name the term; tell me whether I got it (a close synonym counts, a neighbouring idea does not), then go on. At the end, list the ones I missed and offer to make flashcards for them.',
    ...round.map((t, i) => {
      const before =
        shakyLabel(t) ?? (isConfirmingTerm(t) ? 'Known last time, checking it stuck' : null)
      const note = before ? ` [${before.toLowerCase()}]` : ''
      return `${i + 1}. ${t.term}: ${t.definition} (${termRef(t.bookId, t)})${note}`
    }),
  ]
  if (left > 0) lines.push(`(${left} more terms after these; I'll ask again.)`)
  return lines.join('\n')
}

/**
 * Asks for a retrieval drill on up to DRILL_SIZE terms, shakiest first: Corvus gives each
 * definition without the term, the learner names it.
 */
export function termDrillPrompt(
  bookId: string,
  terms: readonly BookTermDto[],
): { text: string; count: number } {
  const round = drillOrder(terms).slice(0, DRILL_SIZE)
  return {
    text: drillPromptText(
      round.map((t) => ({ ...t, bookId })),
      terms.length - round.length,
    ),
    count: round.length,
  }
}

/** The same drill on Daily review's due terms, which may come from several books. */
export function dueTermsDrillPrompt(terms: readonly DueTermDto[]): { text: string; count: number } {
  const round = drillOrder(terms).slice(0, DRILL_SIZE)
  return { text: drillPromptText(round, terms.length - round.length), count: round.length }
}

export function drillLabel(count: number): string {
  if (count > DRILL_SIZE) return `Test me on ${DRILL_SIZE} of these`
  return count === 1 ? 'Test me on this one' : `Test me on these ${count}`
}

export function shakyToggleLabel(count: number): string {
  return `Shaky only (${count})`
}
