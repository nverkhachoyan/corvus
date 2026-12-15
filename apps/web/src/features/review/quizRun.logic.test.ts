import { type AttemptDto, MAX_TYPED_ANSWER, type QuizQuestion } from '@corvus/shared/artifacts'
import { describe, expect, it } from 'vitest'
import {
  choiceKeyIndex,
  choicesVisible,
  createInitialQuizSession,
  type QuizSessionAction,
  type QuizSessionState,
  quizSessionReducer,
  submissionOnAdvance,
} from './quizRun.logic.ts'

const QUESTIONS: QuizQuestion[] = [
  {
    prompt: 'First question?',
    choices: ['Alpha', 'Beta', 'Gamma'],
    answer: 1,
    explanation: 'Beta is right.',
    citations: [],
  },
  {
    prompt: 'Second question?',
    choices: ['One', 'Two'],
    answer: 0,
    explanation: 'One is right.',
    citations: [],
  },
]

function dispatchAll(
  actions: readonly QuizSessionAction[],
  initial: QuizSessionState = createInitialQuizSession(null),
): QuizSessionState {
  return actions.reduce(quizSessionReducer, initial)
}

describe('quizSessionReducer', () => {
  it('walks through start, select, check, advance, and finishes in results', () => {
    const mid = dispatchAll([
      { type: 'start', questions: QUESTIONS, shuffle: false },
      { type: 'select', choice: 1 },
      { type: 'check' },
    ])

    expect(mid.view).toEqual({ name: 'run' })
    expect(mid.run?.pos).toBe(0)
    expect(mid.run?.checked).toBe(true)
    expect(mid.run?.answers).toEqual([1, null])
    expect(submissionOnAdvance(mid.run)).toBeNull()

    const q2Checked = dispatchAll(
      [{ type: 'advance' }, { type: 'select', choice: 0 }, { type: 'check' }],
      mid,
    )
    expect(q2Checked.run?.pos).toBe(1)
    expect(q2Checked.run?.checked).toBe(true)
    expect(submissionOnAdvance(q2Checked.run)).toEqual({ answers: [1, 0] })

    const done = quizSessionReducer(q2Checked, { type: 'advance' })
    expect(done.run).toBeNull()
    expect(done.view).toEqual({
      name: 'results',
      graded: {
        order: [0, 1],
        answers: [1, 0],
        confidence: [null, null],
        typed: [null, null],
        practice: false,
        attempt: null,
      },
    })
  })

  it('guards against checking unanswered, re-selecting after check, and advancing before check', () => {
    const started = quizSessionReducer(createInitialQuizSession(null), {
      type: 'start',
      questions: QUESTIONS,
      shuffle: false,
    })

    // Cannot check or advance before selecting.
    expect(quizSessionReducer(started, { type: 'check' })).toBe(started)
    expect(quizSessionReducer(started, { type: 'advance' })).toBe(started)

    // After checking, selecting another choice is ignored.
    const checked = dispatchAll([{ type: 'select', choice: 2 }, { type: 'check' }], started)
    expect(quizSessionReducer(checked, { type: 'select', choice: 0 })).toBe(checked)
  })

  it('handles dont_know by recording null and marking checked', () => {
    const state = dispatchAll([
      { type: 'start', questions: QUESTIONS, shuffle: false },
      { type: 'select', choice: 1 },
      { type: 'dont_know' },
    ])

    expect(state.run?.checked).toBe(true)
    expect(state.run?.answers).toEqual([null, null])
  })

  it('marks subset runs as practice and does not request attempt submission', () => {
    const checked = dispatchAll([
      { type: 'start', questions: QUESTIONS, shuffle: false, subset: [1] },
      { type: 'select', choice: 0 },
      { type: 'check' },
    ])

    expect(checked.run?.practice).toBe(true)
    expect(submissionOnAdvance(checked.run)).toBeNull()

    const done = quizSessionReducer(checked, { type: 'advance' })
    expect(done.view).toEqual({
      name: 'results',
      graded: {
        order: [1],
        answers: [null, 0],
        confidence: [null, null],
        typed: [null, null],
        practice: true,
        attempt: null,
      },
    })
  })

  it('keeps what was written per question, submits it trimmed, and freezes it once checked', () => {
    const typedFirst = dispatchAll([
      { type: 'start', questions: QUESTIONS, shuffle: false },
      { type: 'type', text: '  it duplicates the process  ' },
      { type: 'select', choice: 1 },
      { type: 'check' },
    ])
    expect(typedFirst.run?.typed).toEqual(['  it duplicates the process  ', ''])
    expect(quizSessionReducer(typedFirst, { type: 'type', text: 'changed' })).toBe(typedFirst)

    const second = dispatchAll(
      [{ type: 'advance' }, { type: 'type', text: '   ' }, { type: 'dont_know' }],
      typedFirst,
    )
    expect(submissionOnAdvance(second.run)).toEqual({
      answers: [1, null],
      typed: ['it duplicates the process', null],
    })
    const done = quizSessionReducer(second, { type: 'advance' })
    expect(done.view.name === 'results' && done.view.graded.typed).toEqual([
      'it duplicates the process',
      null,
    ])
  })

  it('caps a written answer at the length an attempt keeps', () => {
    const state = dispatchAll([
      { type: 'start', questions: QUESTIONS, shuffle: false },
      { type: 'type', text: 'x'.repeat(MAX_TYPED_ANSWER + 50) },
    ])
    expect(state.run?.typed[0]).toHaveLength(MAX_TYPED_ANSWER)
  })

  it('shows what a past attempt wrote', () => {
    const attempt: AttemptDto = {
      id: 3,
      answers: [0, null],
      typed: ['a guess', null],
      score: 0,
      createdAt: '2026-12-14T10:00:00Z',
    }
    const shown = quizSessionReducer(createInitialQuizSession(null), {
      type: 'show_attempt',
      questionCount: 2,
      attempt,
    })
    expect(shown.view.name === 'results' && shown.view.graded.typed).toEqual(['a guess', null])
  })

  it('preserves an in-progress run across close, viewing a past attempt, and resume', () => {
    const attempt: AttemptDto = {
      id: 7,
      score: 1,
      answers: [1, 1],
      createdAt: '2026-04-12T10:00:00.000Z',
    }

    const inProgress = dispatchAll([
      { type: 'start', questions: QUESTIONS, shuffle: false },
      { type: 'select', choice: 1 },
      { type: 'close' },
    ])
    expect(inProgress.view).toEqual({ name: 'intro' })
    expect(inProgress.run?.answers).toEqual([1, null])

    const viewingAttempt = quizSessionReducer(inProgress, {
      type: 'show_attempt',
      questionCount: QUESTIONS.length,
      attempt,
    })
    expect(viewingAttempt.view.name).toBe('results')
    expect(viewingAttempt.run).toBe(inProgress.run)

    const resumed = quizSessionReducer(viewingAttempt, { type: 'resume' })
    expect(resumed.view).toEqual({ name: 'run' })
    expect(resumed.run?.answers).toEqual([1, null])
  })
})

describe('confidence', () => {
  it('records the confidence a question was checked with and submits it', () => {
    const done = dispatchAll([
      { type: 'start', questions: QUESTIONS, shuffle: false },
      { type: 'select', choice: 0 },
      { type: 'check', confidence: 'sure' },
      { type: 'advance' },
      { type: 'select', choice: 0 },
      { type: 'check', confidence: 'guess' },
    ])
    expect(done.run?.confidence).toEqual(['sure', 'guess'])
    expect(submissionOnAdvance(done.run)).toEqual({
      answers: [0, 0],
      confidence: ['sure', 'guess'],
    })
    const results = quizSessionReducer(done, { type: 'advance' })
    expect(results.view.name === 'results' && results.view.graded.confidence).toEqual([
      'sure',
      'guess',
    ])
  })

  it("clears it when the learner says they don't know", () => {
    const state = dispatchAll([
      { type: 'start', questions: QUESTIONS, shuffle: false },
      { type: 'select', choice: 0 },
      { type: 'dont_know' },
    ])
    expect(state.run?.confidence).toEqual([null, null])
  })

  it('shows a past attempt with its confidence, or none for older attempts', () => {
    const rated: AttemptDto = {
      id: 3,
      score: 0.5,
      answers: [0, 0],
      confidence: ['sure', null],
      createdAt: '2026-12-14T10:00:00.000Z',
    }
    const show = (attempt: AttemptDto) =>
      quizSessionReducer(createInitialQuizSession(null), {
        type: 'show_attempt',
        questionCount: 2,
        attempt,
      }).view
    const withRating = show(rated)
    expect(withRating.name === 'results' && withRating.graded.confidence).toEqual(['sure', null])
    const { confidence: _, ...older } = rated
    const without = show(older)
    expect(without.name === 'results' && without.graded.confidence).toEqual([null, null])
  })
})

describe('choicesVisible', () => {
  const run = dispatchAll([{ type: 'start', questions: QUESTIONS, shuffle: false }]).run
  if (!run) throw new Error('no run')

  it('always shows the choices with Answer first off', () => {
    expect(choicesVisible(false, run, new Set())).toBe(true)
  })

  it('hides them with Answer first on until shown, picked from, or checked', () => {
    expect(choicesVisible(true, run, new Set())).toBe(false)
    expect(choicesVisible(true, run, new Set([1]))).toBe(false)
    expect(choicesVisible(true, run, new Set([0]))).toBe(true)
    expect(choicesVisible(true, { ...run, answers: [2, null] }, new Set())).toBe(true)
    expect(choicesVisible(true, { ...run, checked: true }, new Set())).toBe(true)
  })
})

describe('choiceKeyIndex', () => {
  it('maps digits 1-9 and letters a-i to 0-based indices', () => {
    expect(choiceKeyIndex('1')).toBe(0)
    expect(choiceKeyIndex('9')).toBe(8)
    expect(choiceKeyIndex('a')).toBe(0)
    expect(choiceKeyIndex('D')).toBe(3)
    expect(choiceKeyIndex('0')).toBeNull()
    expect(choiceKeyIndex('j')).toBeNull()
    expect(choiceKeyIndex('Enter')).toBeNull()
  })
})
