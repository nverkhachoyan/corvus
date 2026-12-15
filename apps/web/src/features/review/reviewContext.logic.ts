import type { ReviewContext } from '@corvus/shared/chat'
import type { DeckRun, QuizRun } from '../../lib/study.ts'

export function quizReviewContext(
  artifactId: string,
  run: QuizRun | null,
  running: boolean,
  choicesHidden = false,
): ReviewContext {
  const item = running && run ? run.order[run.pos] : undefined
  if (!run || item === undefined) return { artifactId }
  const context = { artifactId, item, answer: run.answers[item] ?? null, revealed: run.checked }
  if (choicesHidden && !run.checked) return { ...context, choicesHidden: true }
  const confidence = run.checked ? run.confidence[item] : null
  return confidence ? { ...context, confidence } : context
}

export function deckReviewContext(
  artifactId: string,
  run: DeckRun | null,
  running: boolean,
): ReviewContext {
  const item = running && run && !run.done ? run.order[run.pos] : undefined
  if (!run || item === undefined) return { artifactId }
  return { artifactId, item, revealed: run.revealed }
}

/** Adds what the learner typed on the open card; nothing when no card is open or the box is empty. */
export function withTyped(context: ReviewContext, typed: string): ReviewContext {
  if (context.item === undefined || context.item === null || typed.trim() === '') return context
  return { ...context, typed }
}
