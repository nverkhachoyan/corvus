import type { ReviewContext } from '@corvus/shared/chat'
import type { DeckRun, QuizRun } from '../../lib/study.ts'

/**
 * What a quiz has on screen, for the companion's turns (M18): the question open in a run, the
 * choice picked on it and whether it was checked; just the quiz on its cover or results.
 */
export function quizReviewContext(
  artifactId: string,
  run: QuizRun | null,
  running: boolean,
): ReviewContext {
  const item = running && run ? run.order[run.pos] : undefined
  if (!run || item === undefined) return { artifactId }
  return { artifactId, item, answer: run.answers[item] ?? null, revealed: run.checked }
}

/** What a deck has on screen: the card open in a pass and whether it was turned. */
export function deckReviewContext(
  artifactId: string,
  run: DeckRun | null,
  running: boolean,
): ReviewContext {
  const item = running && run && !run.done ? run.order[run.pos] : undefined
  if (!run || item === undefined) return { artifactId }
  return { artifactId, item, revealed: run.revealed }
}
