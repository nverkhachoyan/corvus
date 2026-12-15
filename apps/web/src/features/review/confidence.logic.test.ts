import type { QuizQuestion } from '@corvus/shared/artifacts'
import { describe, expect, it } from 'vitest'
import {
  attemptToRelearn,
  calibration,
  calibrationNote,
  confidenceFeedback,
  confidenceKey,
  confidenceTag,
  confidentMisses,
  luckyGuesses,
  relearnCount,
  toRelearn,
} from './confidence.logic.ts'

const question = (answer: number): QuizQuestion => ({
  prompt: 'Q?',
  choices: ['a', 'b', 'c'],
  answer,
  explanation: '',
  citations: [],
})

const QUESTIONS = [question(0), question(1), question(2), question(0), question(1)]

const GRADED = {
  order: [0, 1, 2, 3, 4],
  answers: [0, 2, 2, 0, null],
  confidence: ['sure' as const, 'sure' as const, 'guess' as const, 'unsure' as const, null],
}

describe('confidenceKey', () => {
  it('maps J, K and L to sure, unsure and guess', () => {
    expect(confidenceKey('j')).toBe('sure')
    expect(confidenceKey('K')).toBe('unsure')
    expect(confidenceKey('l')).toBe('guess')
    expect(confidenceKey('a')).toBeNull()
    expect(confidenceKey('Enter')).toBeNull()
  })
})

describe('calibration', () => {
  it('counts right answers per confidence, leaving out unrated ones', () => {
    expect(calibration(QUESTIONS, GRADED)).toEqual([
      { level: 'sure', label: 'Sure', rated: 2, right: 1 },
      { level: 'unsure', label: 'Unsure', rated: 1, right: 1 },
      { level: 'guess', label: 'Guess', rated: 1, right: 1 },
    ])
    expect(
      calibration(QUESTIONS, { ...GRADED, confidence: GRADED.confidence.map(() => null) }),
    ).toEqual([])
  })

  it('only counts the questions in the run', () => {
    expect(calibration(QUESTIONS, { ...GRADED, order: [2] })).toEqual([
      { level: 'guess', label: 'Guess', rated: 1, right: 1 },
    ])
  })
})

describe('confident misses and lucky guesses', () => {
  it('finds wrong answers marked sure and right answers marked as a guess', () => {
    expect(confidentMisses(QUESTIONS, GRADED)).toEqual([1])
    expect(luckyGuesses(QUESTIONS, GRADED)).toEqual([2])
  })
})

describe('calibrationNote', () => {
  it('counts confident misses and lucky guesses, or says nothing', () => {
    expect(calibrationNote(1, 0)).toBe(
      '1 answer you were sure of was wrong; that is the one to dig into.',
    )
    expect(calibrationNote(2, 3)).toBe(
      '2 answers you were sure of were wrong; those are the ones to dig into. 3 lucky guesses count as not known yet.',
    )
    expect(calibrationNote(0, 1)).toBe('1 lucky guess counts as not known yet.')
    expect(calibrationNote(0, 0)).toBeNull()
  })
})

describe('confidenceFeedback and confidenceTag', () => {
  it('speaks up for a confident miss and a lucky guess', () => {
    expect(confidenceFeedback(false, 'sure')?.tone).toBe('warn')
    expect(confidenceFeedback(true, 'guess')?.text).toContain('comes back with the misses')
    expect(confidenceFeedback(true, 'unsure')?.tone).toBe('plain')
    expect(confidenceFeedback(true, 'sure')).toBeNull()
    expect(confidenceFeedback(false, null)).toBeNull()
    expect(confidenceTag(false, 'sure')).toBe('Sure, but wrong')
    expect(confidenceTag(true, 'guess')).toBe('Lucky guess')
    expect(confidenceTag(true, 'sure')).toBeNull()
    expect(confidenceTag(false, 'guess')).toBeNull()
  })
})

describe('what a retake takes back', () => {
  it('takes misses and lucky guesses in the order they were asked', () => {
    expect(toRelearn(QUESTIONS, { ...GRADED, order: [4, 2, 1, 0, 3] })).toEqual({
      missed: [4, 1],
      guessed: [2],
      order: [4, 2, 1],
    })
  })

  it('takes lucky guesses back when every answer was right', () => {
    const relearn = toRelearn(QUESTIONS, {
      order: [0, 1, 2],
      answers: [0, 1, 2],
      confidence: ['guess', 'sure', 'guess'],
    })
    expect(relearn).toEqual({ missed: [], guessed: [0, 2], order: [0, 2] })
    expect(relearnCount(relearn)).toBe('2 lucky guesses')
  })

  it('reads a saved attempt, with or without ratings', () => {
    expect(
      attemptToRelearn(QUESTIONS, { answers: GRADED.answers, confidence: GRADED.confidence }),
    ).toEqual({ missed: [1, 4], guessed: [2], order: [1, 2, 4] })
    expect(attemptToRelearn(QUESTIONS, { answers: [0, 1, 2] })).toEqual({
      missed: [3, 4],
      guessed: [],
      order: [3, 4],
    })
  })

  it('names what goes back', () => {
    expect(relearnCount({ missed: [1, 2], guessed: [], order: [1, 2] })).toBe('2 missed')
    expect(relearnCount({ missed: [], guessed: [3], order: [3] })).toBe('1 lucky guess')
    expect(relearnCount({ missed: [1, 2], guessed: [3], order: [1, 2, 3] })).toBe(
      '2 missed, 1 guessed',
    )
  })
})
