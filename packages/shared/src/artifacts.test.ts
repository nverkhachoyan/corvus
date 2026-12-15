import { describe, expect, it } from 'vitest'
import { cardsPerFile, type PassageCardDto } from './artifacts.ts'

function card(overrides: Partial<PassageCardDto> = {}): PassageCardDto {
  return {
    file: 'ch06/01-disks.md',
    block: 'b1',
    deckId: 'd1',
    deckTitle: 'Disks',
    cardIndex: 0,
    front: 'Front',
    back: 'Back',
    state: 'review',
    dueAt: null,
    isDue: false,
    lapses: 0,
    ...overrides,
  }
}

describe('cardsPerFile', () => {
  it('counts a card once per file even when it cites several paragraphs there', () => {
    const counts = cardsPerFile([
      card({ block: 'b1' }),
      card({ block: 'b2' }),
      card({ cardIndex: 1, isDue: true }),
      card({ deckId: 'd2', file: 'ch06/02-other.md', isDue: true }),
    ])
    expect(counts.get('ch06/01-disks.md')).toEqual({ cards: 2, due: 1 })
    expect(counts.get('ch06/02-other.md')).toEqual({ cards: 1, due: 1 })
  })
})
