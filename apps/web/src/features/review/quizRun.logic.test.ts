import type { AttemptDto, QuizQuestion } from '@corvus/shared/artifacts'
import { describe, expect, it } from 'vitest'
import {
  answersToSubmitOnAdvance,
  choiceKeyIndex,
  createInitialQuizSession,
  type QuizSessionAction,
  type QuizSessionState,
  quizSessionReducer,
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
    expect(answersToSubmitOnAdvance(mid.run)).toBeNull()

    const q2Checked = dispatchAll(
      [{ type: 'advance' }, { type: 'select', choice: 0 }, { type: 'check' }],
      mid,
    )
    expect(q2Checked.run?.pos).toBe(1)
    expect(q2Checked.run?.checked).toBe(true)
    expect(answersToSubmitOnAdvance(q2Checked.run)).toEqual([1, 0])

    const done = quizSessionReducer(q2Checked, { type: 'advance' })
    expect(done.run).toBeNull()
    expect(done.view).toEqual({
      name: 'results',
      graded: {
        order: [0, 1],
        answers: [1, 0],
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
    expect(answersToSubmitOnAdvance(checked.run)).toBeNull()

    const done = quizSessionReducer(checked, { type: 'advance' })
    expect(done.view).toEqual({
      name: 'results',
      graded: {
        order: [1],
        answers: [null, 0],
        practice: true,
        attempt: null,
      },
    })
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
