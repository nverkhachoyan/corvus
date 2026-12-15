import type { MissedCardsDto } from '@corvus/shared/artifacts'

export type MissedCardsView =
  | { kind: 'none' }
  | { kind: 'add'; questions: number[]; label: string }
  | { kind: 'in-deck'; deckId: string; deckTitle: string }

export function missedCardsView(missed: readonly number[], data?: MissedCardsDto): MissedCardsView {
  if (missed.length === 0) return { kind: 'none' }
  const added = new Set(data?.questions ?? [])
  const questions = missed.filter((i) => !added.has(i))
  if (questions.length > 0) {
    return {
      kind: 'add',
      questions,
      label: `Add ${questions.length} to flashcards`,
    }
  }
  if (!data?.deck) return { kind: 'none' }
  return { kind: 'in-deck', deckId: data.deck.id, deckTitle: data.deck.title }
}

export function addedNote(added: number): string {
  if (added === 0) return 'Already in'
  return `Added ${added === 1 ? '1 card' : `${added} cards`} to`
}
