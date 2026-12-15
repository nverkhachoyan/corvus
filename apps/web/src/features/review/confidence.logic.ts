import type { QuizConfidence, QuizQuestion } from '@corvus/shared/artifacts'
import type { Graded } from './quizRun.logic.ts'

export const CONFIDENCE_CHOICES: readonly {
  level: QuizConfidence
  label: string
  key: string
}[] = [
  { level: 'sure', label: 'Sure', key: 'J' },
  { level: 'unsure', label: 'Unsure', key: 'K' },
  { level: 'guess', label: 'Guess', key: 'L' },
]

/** J, K and L check the picked answer as sure, unsure or a guess; A–I already pick choices. */
export function confidenceKey(key: string): QuizConfidence | null {
  const upper = key.toUpperCase()
  return CONFIDENCE_CHOICES.find((choice) => choice.key === upper)?.level ?? null
}

type Rated = Pick<Graded, 'order' | 'answers' | 'confidence'>

function isRight(questions: readonly QuizQuestion[], graded: Rated, qi: number): boolean {
  return graded.answers[qi] === questions[qi]?.answer
}

/** Right but marked as a guess: not known yet, so these go back with the misses. */
export function luckyGuesses(questions: readonly QuizQuestion[], graded: Rated): number[] {
  return graded.order.filter(
    (qi) => graded.confidence[qi] === 'guess' && isRight(questions, graded, qi),
  )
}

export type Relearn = { missed: number[]; guessed: number[]; order: number[] }

/** What goes back into a retake: misses and lucky guesses, in the order they were asked. */
export function toRelearn(questions: readonly QuizQuestion[], graded: Rated): Relearn {
  const missed = graded.order.filter((qi) => !isRight(questions, graded, qi))
  const guessed = luckyGuesses(questions, graded)
  const back = new Set([...missed, ...guessed])
  return { missed, guessed, order: graded.order.filter((qi) => back.has(qi)) }
}

/** The same from a saved attempt, which keeps answers in question order. */
export function attemptToRelearn(
  questions: readonly QuizQuestion[],
  attempt: { answers: readonly (number | null)[]; confidence?: readonly (QuizConfidence | null)[] },
): Relearn {
  return toRelearn(questions, {
    order: questions.map((_, i) => i),
    answers: questions.map((_, i) => attempt.answers[i] ?? null),
    confidence: questions.map((_, i) => attempt.confidence?.[i] ?? null),
  })
}

/** "2 missed", "1 lucky guess", or "2 missed, 1 guessed". */
export function relearnCount({ missed, guessed }: Relearn): string {
  if (guessed.length === 0) return `${missed.length} missed`
  if (missed.length === 0) {
    return guessed.length === 1 ? '1 lucky guess' : `${guessed.length} lucky guesses`
  }
  return `${missed.length} missed, ${guessed.length} guessed`
}

export function confidentMisses(questions: readonly QuizQuestion[], graded: Rated): number[] {
  return graded.order.filter(
    (qi) => graded.confidence[qi] === 'sure' && !isRight(questions, graded, qi),
  )
}

export type CalibrationRow = { level: QuizConfidence; label: string; rated: number; right: number }

export function calibration(questions: readonly QuizQuestion[], graded: Rated): CalibrationRow[] {
  return CONFIDENCE_CHOICES.flatMap(({ level, label }) => {
    const items = graded.order.filter((qi) => graded.confidence[qi] === level)
    if (items.length === 0) return []
    const right = items.filter((qi) => isRight(questions, graded, qi)).length
    return [{ level, label, rated: items.length, right }]
  })
}

export function calibrationNote(sureMisses: number, guesses: number): string | null {
  const parts: string[] = []
  if (sureMisses > 0) {
    parts.push(
      sureMisses === 1
        ? '1 answer you were sure of was wrong; that is the one to dig into.'
        : `${sureMisses} answers you were sure of were wrong; those are the ones to dig into.`,
    )
  }
  if (guesses > 0) {
    parts.push(
      guesses === 1
        ? '1 lucky guess counts as not known yet.'
        : `${guesses} lucky guesses count as not known yet.`,
    )
  }
  return parts.length > 0 ? parts.join(' ') : null
}

export type ConfidenceFeedback = { tone: 'warn' | 'note' | 'plain'; text: string }

export function confidenceFeedback(
  right: boolean,
  confidence: QuizConfidence | null,
): ConfidenceFeedback | null {
  if (confidence === null) return null
  if (!right && confidence === 'sure') {
    return {
      tone: 'warn',
      text: 'You were sure of this one. Work out what made your pick look right; that is the idea to fix.',
    }
  }
  if (right && confidence === 'guess') {
    return { tone: 'note', text: 'Right, but a guess. It comes back with the misses.' }
  }
  if (right && confidence === 'unsure') {
    return { tone: 'plain', text: 'Right, though you were unsure.' }
  }
  return null
}

/** The tag a reviewed question carries in the results list: only the two that change what to study. */
export function confidenceTag(right: boolean, confidence: QuizConfidence | null): string | null {
  if (!right && confidence === 'sure') return 'Sure, but wrong'
  if (right && confidence === 'guess') return 'Lucky guess'
  return null
}
