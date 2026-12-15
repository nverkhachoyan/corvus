import type {
  AttemptDto,
  QuizConfidence,
  QuizQuestion,
  SubmitAttemptRequest,
} from '@corvus/shared/artifacts'
import { isRunComplete, type QuizRun, startQuizRun } from '../../lib/study.ts'

export type Graded = {
  order: number[]
  answers: (number | null)[]
  confidence: (QuizConfidence | null)[]
  practice: boolean
  attempt: AttemptDto | null
}

type QuizView = { name: 'intro' } | { name: 'run' } | { name: 'results'; graded: Graded }

export type SaveState =
  | { status: 'idle' | 'saving' | 'saved' }
  | { status: 'error'; message: string; submission: SubmitAttemptRequest }

export type QuizSessionState = {
  readonly run: QuizRun | null
  readonly view: QuizView
}

export type QuizSessionAction =
  | {
      readonly type: 'start'
      readonly questions: readonly QuizQuestion[]
      readonly shuffle: boolean
      readonly subset?: readonly number[]
      readonly rng?: () => number
    }
  | { readonly type: 'resume' }
  | { readonly type: 'select'; readonly choice: number }
  | { readonly type: 'check'; readonly confidence?: QuizConfidence }
  | { readonly type: 'dont_know' }
  | { readonly type: 'advance' }
  | {
      readonly type: 'show_attempt'
      readonly questionCount: number
      readonly attempt: AttemptDto
    }
  | { readonly type: 'close' }

export function choiceKeyIndex(key: string): number | null {
  if (/^[1-9]$/.test(key)) return Number(key) - 1
  const lower = key.toLowerCase()
  if (/^[a-i]$/.test(lower)) return lower.charCodeAt(0) - 97
  return null
}

function withAnswer(
  run: QuizRun,
  choice: number | null,
  confidence: QuizConfidence | null = null,
): QuizRun {
  const qi = run.order[run.pos]
  return {
    ...run,
    answers: run.answers.map((a, i) => (i === qi ? choice : a)),
    confidence: run.confidence.map((c, i) => (i === qi ? confidence : c)),
  }
}

/** With Answer first on, a question's choices stay hidden until shown, picked from, or checked. */
export function choicesVisible(
  answerFirst: boolean,
  run: QuizRun,
  shown: ReadonlySet<number>,
): boolean {
  if (!answerFirst || run.checked) return true
  const qi = run.order[run.pos]
  if (qi === undefined) return true
  return shown.has(qi) || run.answers[qi] !== null
}

export function createInitialQuizSession(savedRun: QuizRun | null): QuizSessionState {
  return { run: savedRun, view: { name: 'intro' } }
}

export function quizSessionReducer(
  state: QuizSessionState,
  action: QuizSessionAction,
): QuizSessionState {
  switch (action.type) {
    case 'start': {
      const options = {
        shuffle: action.shuffle,
        ...(action.subset ? { subset: action.subset } : {}),
        ...(action.rng ? { rng: action.rng } : {}),
      }
      return {
        run: startQuizRun(action.questions, options),
        view: { name: 'run' },
      }
    }

    case 'resume':
      return state.run ? { ...state, view: { name: 'run' } } : state

    case 'select': {
      const { run } = state
      if (!run || run.checked) return state
      return { ...state, run: withAnswer(run, action.choice) }
    }

    case 'check': {
      const { run } = state
      if (!run || run.checked) return state
      const qi = run.order[run.pos]
      const choice = qi === undefined ? null : (run.answers[qi] ?? null)
      if (choice === null) return state
      return {
        ...state,
        run: { ...withAnswer(run, choice, action.confidence ?? null), checked: true },
      }
    }

    case 'dont_know': {
      const { run } = state
      if (!run || run.checked) return state
      return { ...state, run: { ...withAnswer(run, null), checked: true } }
    }

    case 'advance': {
      const { run } = state
      if (!run?.checked) return state
      if (isRunComplete(run)) {
        return {
          run: null,
          view: {
            name: 'results',
            graded: {
              order: run.order,
              answers: run.answers,
              confidence: run.confidence,
              practice: run.practice,
              attempt: null,
            },
          },
        }
      }
      return {
        ...state,
        run: { ...run, pos: run.pos + 1, checked: false },
      }
    }

    case 'show_attempt':
      return {
        ...state,
        view: {
          name: 'results',
          graded: {
            order: Array.from({ length: action.questionCount }, (_, i) => i),
            answers: action.attempt.answers,
            confidence:
              action.attempt.confidence ?? Array.from({ length: action.questionCount }, () => null),
            practice: false,
            attempt: action.attempt,
          },
        },
      }

    case 'close':
      return { ...state, view: { name: 'intro' } }
  }
}

export function submissionOnAdvance(run: QuizRun | null): SubmitAttemptRequest | null {
  if (!run?.checked || !isRunComplete(run) || run.practice) return null
  return run.confidence.some((c) => c !== null)
    ? { answers: run.answers, confidence: run.confidence }
    : { answers: run.answers }
}
