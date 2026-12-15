import type { PassageCardDto } from '@corvus/shared/artifacts'
import { formatNextDue } from '../review/dueQueue.logic.ts'

export const cardKey = (card: PassageCardDto): string => `${card.deckId}:${card.cardIndex}`

export function cardsByBlock(
  cards: readonly PassageCardDto[],
  file: string,
): Map<string, PassageCardDto[]> {
  const map = new Map<string, PassageCardDto[]>()
  for (const card of cards) {
    if (card.file !== file) continue
    map.set(card.block, [...(map.get(card.block) ?? []), card])
  }
  return map
}

/** A due card, or one never studied, can be rated where it is read; others would be early. */
export const canRate = (card: PassageCardDto): boolean => card.isDue || card.state === 'new'

export function passageCardsLabel(cards: readonly PassageCardDto[]): string {
  const due = cards.filter((c) => c.isDue).length
  const fresh = cards.filter((c) => c.state === 'new').length
  return [
    cards.length === 1 ? '1 card' : `${cards.length} cards`,
    due > 0 ? `${due} due` : null,
    fresh > 0 ? `${fresh} new` : null,
  ]
    .filter(Boolean)
    .join(' · ')
}

export function passageCardStatus(card: PassageCardDto, nowMs: number = Date.now()): string {
  if (card.state === 'new') return 'New'
  if (card.isDue) return 'Due'
  const next = formatNextDue(card.dueAt, nowMs)
  return next ? `Next review ${next}` : 'Studied'
}
