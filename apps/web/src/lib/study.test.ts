import type { QuizQuestion } from '@corvus/shared'
import { describe, expect, it } from 'vitest'
import { buildChoiceOrders, missedQuestionIndices, shuffleIndices } from './study.ts'

const SAMPLE_QUESTIONS: QuizQuestion[] = [
  {
    prompt: 'Q1',
    choices: ['A', 'B', 'C', 'D'],
    answer: 1,
    explanation: 'B is right.',
    citations: ['sysprog:main.c#L1-5'],
  },
  {
    prompt: 'Q2',
    choices: ['X', 'Y', 'Z'],
    answer: 2,
    explanation: 'Z is right.',
    citations: ['sysprog:main.c#L6-10'],
  },
  {
    prompt: 'Q3',
    choices: ['True', 'False'],
    answer: 0,
    explanation: 'True.',
    citations: ['sysprog:main.c#L11-15'],
  },
]

describe('study helpers', () => {
  it('produces a valid permutation in shuffleIndices', () => {
    const out = shuffleIndices(6, () => 0.25)
    expect(out).toHaveLength(6)
    expect([...out].sort((a, b) => a - b)).toEqual([0, 1, 2, 3, 4, 5])
  })

  it('preserves canonical order when shuffle is false and permutes when true', () => {
    expect(buildChoiceOrders(SAMPLE_QUESTIONS, false)).toEqual([
      [0, 1, 2, 3],
      [0, 1, 2],
      [0, 1],
    ])
    const shuffled = buildChoiceOrders(SAMPLE_QUESTIONS, true, () => 0)
    expect(shuffled[0]).toHaveLength(4)
    expect([...(shuffled[0] ?? [])].sort((a, b) => a - b)).toEqual([0, 1, 2, 3])
    expect(shuffled[0]).not.toEqual([0, 1, 2, 3])
  })

  it('finds wrong and skipped question indices', () => {
    expect(missedQuestionIndices(SAMPLE_QUESTIONS, [1, 0, null])).toEqual([1, 2])
    expect(missedQuestionIndices(SAMPLE_QUESTIONS, [1, 2, 0])).toEqual([])
  })
})
