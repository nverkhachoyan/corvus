import type { PassageCardDto } from '@corvus/shared/artifacts'
import { describe, expect, it } from 'vitest'
import {
  canRate,
  cardKey,
  cardsByBlock,
  passageCardStatus,
  passageCardsLabel,
} from './passageCards.logic.ts'

const NOW = Date.parse('2026-12-14T12:00:00Z')

function card(overrides: Partial<PassageCardDto> = {}): PassageCardDto {
  return {
    file: 'ch06/01-disks.md',
    block: 'bbbbbbb',
    deckId: 'd1',
    deckTitle: 'Disks',
    cardIndex: 0,
    front: 'Front',
    back: 'Back',
    state: 'review',
    dueAt: '2026-12-18T12:00:00Z',
    isDue: false,
    lapses: 0,
    ...overrides,
  }
}

describe('cardsByBlock', () => {
  it("groups one file's cards by paragraph in order and skips other files", () => {
    const a = card({ cardIndex: 0 })
    const b = card({ cardIndex: 1, block: 'bdddddd' })
    const c = card({ cardIndex: 2 })
    const other = card({ file: 'ch06/02-structure.md' })
    const map = cardsByBlock([a, b, other, c], 'ch06/01-disks.md')
    expect([...map.keys()]).toEqual(['bbbbbbb', 'bdddddd'])
    expect(map.get('bbbbbbb')?.map(cardKey)).toEqual(['d1:0', 'd1:2'])
  })
})

describe('passageCardsLabel', () => {
  it('counts the cards and says how many are due or new', () => {
    expect(passageCardsLabel([card()])).toBe('1 card')
    expect(
      passageCardsLabel([card(), card({ isDue: true }), card({ state: 'new', dueAt: null })]),
    ).toBe('3 cards · 1 due · 1 new')
  })
})

describe('passageCardStatus and canRate', () => {
  it('names new and due cards, and when a studied one comes back', () => {
    const fresh = card({ state: 'new', dueAt: null })
    const due = card({ isDue: true, dueAt: '2026-12-13T12:00:00Z' })
    const later = card()
    expect(passageCardStatus(fresh, NOW)).toBe('New')
    expect(passageCardStatus(due, NOW)).toBe('Due')
    expect(passageCardStatus(later, NOW)).toMatch(/^Next review in 4/)
    expect([fresh, due, later].map(canRate)).toEqual([true, true, false])
  })
})
