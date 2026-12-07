import type { ReviewContext } from '@corvus/shared/chat'
import type { DeckRun, QuizRun } from '../../lib/study.ts'

export function quizReviewContext(
  artifactId: string,
  run: QuizRun | null,
  running: boolean,
): ReviewContext {
  const item = running && run ? run.order[run.pos] : undefined
  if (!run || item === undefined) return { artifactId }
  return { artifactId, item, answer: run.answers[item] ?? null, revealed: run.checked }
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
