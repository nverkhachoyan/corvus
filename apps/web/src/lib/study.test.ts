import type { QuizQuestion } from '@corvus/shared/artifacts'
import { describe, expect, it } from 'vitest'
import {
  againCards,
  buildChoiceOrders,
  isRunComplete,
  missedQuestionIndices,
  parseDeckRun,
  parseQuizRun,
  plainSummary,
  rateCurrentCard,
  scoreAnswers,
  shuffleIndices,
  splitLead,
  startDeckRun,
  startQuizRun,
} from './study.ts'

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

describe('quiz runs', () => {
  it('starts on the first question with nothing answered', () => {
    const run = startQuizRun(SAMPLE_QUESTIONS, { shuffle: false })
    expect(run.order).toEqual([0, 1, 2])
    expect(run.answers).toEqual([null, null, null])
    expect(run.pos).toBe(0)
    expect(run.checked).toBe(false)
    expect(run.practice).toBe(false)
  })

  it('marks a subset run as practice and keeps its order', () => {
    const run = startQuizRun(SAMPLE_QUESTIONS, { subset: [2, 0], shuffle: false })
    expect(run.order).toEqual([2, 0])
    expect(run.practice).toBe(true)
  })

  it('is complete only once the last question is checked', () => {
    const run = startQuizRun(SAMPLE_QUESTIONS, { shuffle: false })
    expect(isRunComplete({ ...run, pos: 2 })).toBe(false)
    expect(isRunComplete({ ...run, pos: 2, checked: true })).toBe(true)
  })

  it('scores only the questions in play', () => {
    expect(scoreAnswers(SAMPLE_QUESTIONS, [0, 1, 2], [1, 0, null])).toEqual({
      correct: 1,
      total: 3,
      missed: [1, 2],
    })
    expect(scoreAnswers(SAMPLE_QUESTIONS, [1], [null, 2, null])).toEqual({
      correct: 1,
      total: 1,
      missed: [],
    })
  })

  it('round-trips a saved run and rejects malformed ones', () => {
    const run = { ...startQuizRun(SAMPLE_QUESTIONS, { shuffle: true }), pos: 1, checked: true }
    run.answers[0] = 1
    expect(parseQuizRun(JSON.parse(JSON.stringify(run)), SAMPLE_QUESTIONS)).toEqual(run)
    expect(parseQuizRun(null, SAMPLE_QUESTIONS)).toBeNull()
    expect(parseQuizRun({ ...run, pos: 3 }, SAMPLE_QUESTIONS)).toBeNull()
    expect(parseQuizRun({ ...run, order: [0, 0] }, SAMPLE_QUESTIONS)).toBeNull()
    expect(parseQuizRun({ ...run, answers: [9, null, null] }, SAMPLE_QUESTIONS)).toBeNull()
    // A run saved for a different quiz shape is dropped.
    expect(parseQuizRun(run, SAMPLE_QUESTIONS.slice(0, 2))).toBeNull()
  })

  it('reads confidence from a saved run, and none from runs saved before it existed', () => {
    const run = { ...startQuizRun(SAMPLE_QUESTIONS, { shuffle: false }), pos: 1, checked: true }
    run.answers[0] = 1
    run.confidence[0] = 'guess'
    expect(parseQuizRun(JSON.parse(JSON.stringify(run)), SAMPLE_QUESTIONS)).toEqual(run)
    const { confidence: _, ...older } = run
    expect(parseQuizRun(older, SAMPLE_QUESTIONS)?.confidence).toEqual([null, null, null])
    expect(
      parseQuizRun({ ...run, confidence: ['certain', null, null] }, SAMPLE_QUESTIONS),
    ).toBeNull()
    expect(parseQuizRun({ ...run, confidence: [null] }, SAMPLE_QUESTIONS)).toBeNull()
  })

  it('reads written answers from a saved run, and keeps the run when they are missing or damaged', () => {
    const run = startQuizRun(SAMPLE_QUESTIONS, { shuffle: false })
    run.typed[1] = 'a first try'
    expect(parseQuizRun(JSON.parse(JSON.stringify(run)), SAMPLE_QUESTIONS)?.typed).toEqual([
      '',
      'a first try',
      '',
    ])
    const { typed: _, ...older } = run
    expect(parseQuizRun(older, SAMPLE_QUESTIONS)?.typed).toEqual(['', '', ''])
    expect(parseQuizRun({ ...run, typed: ['x'] }, SAMPLE_QUESTIONS)?.typed).toEqual(['', '', ''])
    expect(parseQuizRun({ ...run, typed: [7, 'b', null] }, SAMPLE_QUESTIONS)?.typed).toEqual([
      '',
      'b',
      '',
    ])
  })
})

describe('deck runs', () => {
  it('rates cards in order and finishes after the last one', () => {
    let run = startDeckRun(3, { shuffle: false })
    expect(run.order).toEqual([0, 1, 2])
    run = rateCurrentCard({ ...run, revealed: true }, 'known')
    expect(run.pos).toBe(1)
    expect(run.revealed).toBe(false)
    run = rateCurrentCard(run, 'again')
    run = rateCurrentCard(run, 'again')
    expect(run.done).toBe(true)
    expect(run.pos).toBe(2)
    expect(run.ratings).toEqual(['known', 'again', 'again'])
    expect(againCards(run)).toEqual([1, 2])
    // Rating a finished run changes nothing.
    expect(rateCurrentCard(run, 'known')).toBe(run)
  })

  it('shuffles only the chosen subset', () => {
    const run = startDeckRun(5, { subset: [4, 1, 3], shuffle: true, rng: () => 0 })
    expect([...run.order].sort()).toEqual([1, 3, 4])
    expect(run.ratings).toHaveLength(5)
  })

  it('round-trips a saved run and rejects malformed ones', () => {
    const run = rateCurrentCard(startDeckRun(3, { shuffle: false }), 'again')
    expect(parseDeckRun(JSON.parse(JSON.stringify(run)), 3)).toEqual(run)
    expect(parseDeckRun({ ...run, ratings: ['maybe', null, null] }, 3)).toBeNull()
    expect(parseDeckRun(run, 4)).toBeNull()
  })
})

describe('prompt text helpers', () => {
  it('flattens Markdown to one plain line', () => {
    expect(plainSummary('How many reads for **only block 200** of `st_ino`?')).toBe(
      'How many reads for only block 200 of st_ino?',
    )
    expect(plainSummary('What prints?\n\n```c\nputs("x");\n```\n')).toBe('What prints?')
    expect(plainSummary('Which hold?\n\n- whitespace is skipped\n- the *sign* is read')).toBe(
      'Which hold? whitespace is skipped the sign is read',
    )
    expect(plainSummary('keeps snake_case and a * b')).toBe('keeps snake_case and a * b')
  })

  it('splits the opening paragraph from code and lists', () => {
    expect(splitLead('What prints?\n\n```c\nputs("x");\n```')).toEqual({
      lead: 'What prints?',
      rest: '```c\nputs("x");\n```',
    })
    expect(splitLead('Which hold?\n- one\n- two')).toEqual({
      lead: 'Which hold?',
      rest: '- one\n- two',
    })
    expect(splitLead('Just a question with `code`?')).toEqual({
      lead: 'Just a question with code?',
      rest: '',
    })
    // Nothing to summarize before the code: show it all in the details.
    expect(splitLead('```c\nputs("x");\n```')).toEqual({
      lead: '',
      rest: '```c\nputs("x");\n```',
    })
  })
})
