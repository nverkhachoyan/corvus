import { describe, expect, it } from 'vitest'
import type { DeckRun, QuizRun } from '../../lib/study.ts'
import { deckReviewContext, quizReviewContext, withTyped } from './reviewContext.logic.ts'

const QUIZ: QuizRun = {
  order: [2, 0, 1],
  choiceOrders: [
    [0, 1],
    [0, 1],
    [1, 0],
  ],
  answers: [null, null, 1],
  confidence: [null, null, null],
  typed: ['', '', ''],
  pos: 0,
  checked: true,
  practice: false,
}

const DECK: DeckRun = {
  order: [1, 0],
  pos: 1,
  revealed: false,
  ratings: [null, 'again'],
  done: false,
}

describe('quizReviewContext', () => {
  it('names the question on screen by its index in the quiz, with the pick and the check', () => {
    expect(quizReviewContext('q1', QUIZ, true)).toEqual({
      artifactId: 'q1',
      item: 2,
      answer: 1,
      revealed: true,
    })
  })

  it('is just the quiz on its cover or results', () => {
    expect(quizReviewContext('q1', QUIZ, false)).toEqual({ artifactId: 'q1' })
    expect(quizReviewContext('q1', null, true)).toEqual({ artifactId: 'q1' })
  })
})

describe('quizReviewContext with Answer first', () => {
  const open: QuizRun = { ...QUIZ, checked: false }

  it('says the choices are hidden only while the question is unchecked', () => {
    expect(quizReviewContext('q1', open, true, true)).toEqual({
      artifactId: 'q1',
      item: 2,
      answer: 1,
      revealed: false,
      choicesHidden: true,
    })
    expect(quizReviewContext('q1', QUIZ, true, true)).not.toHaveProperty('choicesHidden')
    expect(quizReviewContext('q1', open, true, false)).not.toHaveProperty('choicesHidden')
  })
})

describe('quizReviewContext with confidence', () => {
  const rated: QuizRun = { ...QUIZ, confidence: [null, null, 'sure'] }

  it('passes the confidence on once the question is checked', () => {
    expect(quizReviewContext('q1', rated, true)).toEqual({
      artifactId: 'q1',
      item: 2,
      answer: 1,
      revealed: true,
      confidence: 'sure',
    })
    expect(quizReviewContext('q1', { ...rated, checked: false }, true)).not.toHaveProperty(
      'confidence',
    )
  })
})

describe('deckReviewContext', () => {
  it('names the card on screen and whether it was turned', () => {
    expect(deckReviewContext('d1', DECK, true)).toEqual({
      artifactId: 'd1',
      item: 0,
      revealed: false,
    })
  })

  it('is just the deck on its cover or at the end of a pass', () => {
    expect(deckReviewContext('d1', DECK, false)).toEqual({ artifactId: 'd1' })
    expect(deckReviewContext('d1', { ...DECK, done: true }, true)).toEqual({ artifactId: 'd1' })
  })
})

describe('withTyped', () => {
  it('adds a typed answer only to an open card and only when something was typed', () => {
    expect(withTyped({ artifactId: 'd1', item: 0, revealed: false }, 'arm')).toEqual({
      artifactId: 'd1',
      item: 0,
      revealed: false,
      typed: 'arm',
    })
    expect(withTyped({ artifactId: 'd1', item: 0 }, '  ')).toEqual({ artifactId: 'd1', item: 0 })
    expect(withTyped({ artifactId: 'd1' }, 'arm')).toEqual({ artifactId: 'd1' })
  })
})
