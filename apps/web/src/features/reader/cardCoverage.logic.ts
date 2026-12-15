import type { SectionCards } from '@corvus/shared/artifacts'
import type { BookSectionDto } from '@corvus/shared/books'

/** The most sections one "make cards" request names, so a long chapter goes in rounds. */
export const CARD_ROUND = 8

export function sectionCardsLabel(counts: SectionCards | undefined): string | null {
  if (!counts) return null
  const cards = counts.cards === 1 ? '1 card' : `${counts.cards} cards`
  return counts.due > 0 ? `${cards} · ${counts.due} due` : cards
}

export type CardCoverage = {
  covered: number
  total: number
  uncovered: readonly BookSectionDto[]
}

export function cardCoverage(
  sections: readonly BookSectionDto[],
  counts: ReadonlyMap<string, SectionCards>,
): CardCoverage {
  const uncovered = sections.filter((s) => !counts.has(s.file))
  return { covered: sections.length - uncovered.length, total: sections.length, uncovered }
}

export function coverageSentence({ covered, total }: CardCoverage): string {
  if (covered === 0) return 'No flashcards from this chapter yet.'
  if (covered === total) {
    return total === 1
      ? 'Flashcards cover this section.'
      : `Flashcards cover all ${total} sections.`
  }
  return `Flashcards cover ${covered} of ${total} sections.`
}

export function coverageAction({ covered, uncovered }: CardCoverage): string | null {
  if (uncovered.length === 0) return null
  if (covered === 0) return 'Make cards for this chapter'
  return uncovered.length === 1
    ? 'Make cards for the other section'
    : `Make cards for the other ${uncovered.length}`
}

/** The request for cards on the sections no card cites yet, a round at a time. */
export function coveragePrompt(
  chapterTitle: string,
  uncovered: readonly BookSectionDto[],
): { text: string; sections: readonly BookSectionDto[] } {
  const sections = uncovered.slice(0, CARD_ROUND)
  const left = uncovered.length - sections.length
  const lines = [
    `Make flashcards for the sections of ${chapterTitle} that have none yet:`,
    ...sections.map((s, i) => `${i + 1}. ${s.title}`),
  ]
  if (left > 0) lines.push(`(${left} more after these; I'll ask again.)`)
  return { text: lines.join('\n'), sections }
}
