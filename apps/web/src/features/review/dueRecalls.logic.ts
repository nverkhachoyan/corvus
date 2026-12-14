import type { DueRecallDto, RecallOutcome } from '@corvus/shared/books'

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

export function showsBookTitles(items: readonly DueRecallDto[]): boolean {
  return new Set(items.map((item) => item.bookId)).size > 1
}

/** The Library's Daily review line: due cards and due section recalls. */
export function dailyReviewMeta(cards: number, sections: number): string {
  if (cards === 0 && sections === 0) return 'All caught up'
  const parts = [
    cards > 0 ? plural(cards, 'card') : null,
    sections > 0 ? plural(sections, 'section') : null,
  ].filter((p): p is string => p !== null)
  return `${parts.join(' · ')} due`
}

export function sectionsToRecallTitle(sections: number): string {
  return `${plural(sections, 'section')} to recall`
}
