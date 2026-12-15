import type { DueRecallDto, DueTermDto, RecallOutcome } from '@corvus/shared/books'

const LAST_VERDICT: Record<RecallOutcome, string> = {
  solid: 'last recalled well',
  partial: 'last recalled in part',
  shaky: 'last recall was shaky',
}

function plural(n: number, noun: string): string {
  return `${n} ${noun}${n === 1 ? '' : 's'}`
}

/** Where a due section sits and how its last recall went; the book only when several are due. */
export function dueRecallMeta(item: DueRecallDto, showBook: boolean): string {
  const last = `${LAST_VERDICT[item.outcome]}${item.peeked ? ', looking back' : ''}`
  return [showBook ? item.bookTitle : null, item.chapterTitle, last]
    .filter((part): part is string => part !== null)
    .join(' · ')
}

export function showsBookTitles(items: readonly Pick<DueRecallDto, 'bookId'>[]): boolean {
  return new Set(items.map((item) => item.bookId)).size > 1
}

/**
 * The Library's Daily review line: due cards, due section recalls, shaky key terms due again and
 * today's planned reading.
 */
export function dailyReviewMeta(cards: number, sections: number, toRead = 0, terms = 0): string {
  const due = [
    cards > 0 ? plural(cards, 'card') : null,
    sections > 0 ? plural(sections, 'section') : null,
    terms > 0 ? plural(terms, 'term') : null,
  ].filter((p): p is string => p !== null)
  if (due.length === 0) return toRead > 0 ? `${plural(toRead, 'section')} to read` : 'All caught up'
  return `${due.join(' · ')} due${toRead > 0 ? ` · ${toRead} to read` : ''}`
}

export function sectionsToRecallTitle(sections: number): string {
  return `${plural(sections, 'section')} to recall`
}

export function termsToRevisitTitle(terms: number): string {
  return `${plural(terms, 'term')} to revisit`
}

/** Where a due term comes from and how it went last time; the book only when several are due. */
export function dueTermMeta(item: DueTermDto, showBook: boolean): string {
  const last =
    item.grasp?.last === 'missed'
      ? 'missed last time'
      : item.grasp?.last === 'muddled'
        ? 'muddled last time'
        : 'known last time, checking it stuck'
  return [showBook ? item.bookTitle : null, item.chapterTitle, last]
    .filter((part): part is string => part !== null)
    .join(' · ')
}
