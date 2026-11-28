import type { QuizQuestion } from '@corvus/shared'

/** Returns a Fisher-Yates shuffled permutation of `0..length-1`. */
export function shuffleIndices(length: number, rng: () => number = Math.random): number[] {
  const arr = Array.from({ length }, (_, i) => i)
  for (let i = arr.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1))
    const tmp = arr[i]
    const other = arr[j]
    if (tmp !== undefined && other !== undefined) {
      arr[i] = other
      arr[j] = tmp
    }
  }
  return arr
}

/**
 * Builds the display-order choice index lists for a quiz. Each entry maps
 * displayed position -> canonical choice index in `question.choices`.
 */
export function buildChoiceOrders(
  questions: readonly QuizQuestion[],
  shuffle: boolean,
  rng: () => number = Math.random,
): number[][] {
  return questions.map((q) =>
    shuffle
      ? shuffleIndices(q.choices.length, rng)
      : Array.from({ length: q.choices.length }, (_, i) => i),
  )
}

/** Canonical indices of questions answered incorrectly or skipped. */
export function missedQuestionIndices(
  questions: readonly QuizQuestion[],
  answers: readonly (number | null)[],
): number[] {
  const missed: number[] = []
  questions.forEach((q, idx) => {
    if (answers[idx] !== q.answer) missed.push(idx)
  })
  return missed
}
