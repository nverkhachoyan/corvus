import { describe, expect, it } from 'vitest'
import { addedNote, missedCardsView } from './missedCards.logic.ts'

const deck = { id: 'd1', title: 'Missed: Inodes', cardCount: 2 }

describe('missedCardsView', () => {
  it('offers nothing without misses', () => {
    expect(missedCardsView([], { deck, questions: [0] })).toEqual({ kind: 'none' })
  })

  it('offers to add the misses not in the deck yet', () => {
    expect(missedCardsView([0, 2])).toEqual({
      kind: 'add',
      questions: [0, 2],
      label: 'Add 2 to flashcards',
    })
    expect(missedCardsView([0, 2, 3], { deck, questions: [0, 1] })).toEqual({
      kind: 'add',
      questions: [2, 3],
      label: 'Add 2 to flashcards',
    })
  })

  it('points at the deck once every miss is in it', () => {
    expect(missedCardsView([1, 0], { deck, questions: [0, 1, 4] })).toEqual({
      kind: 'in-deck',
      deckId: 'd1',
      deckTitle: 'Missed: Inodes',
    })
  })
})

describe('addedNote', () => {
  it('counts the cards added', () => {
    expect(addedNote(0)).toBe('Already in')
    expect(addedNote(1)).toBe('Added 1 card to')
    expect(addedNote(3)).toBe('Added 3 cards to')
  })
})
