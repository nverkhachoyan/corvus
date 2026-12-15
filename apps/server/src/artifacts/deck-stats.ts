import type { DatabaseSync } from 'node:sqlite'
import type { DeckProgressDto } from '@corvus/shared/artifacts'
import { State } from 'ts-fsrs'
import { z } from 'zod'
import { getDeckSchedules } from './fsrs.ts'

const MATURE_INTERVAL_DAYS = 21
export const RETENTION_WINDOW_DAYS = 30
const UPCOMING_DAYS = 7

const DAY_MS = 24 * 60 * 60 * 1000

const priorStateSchema = z.object({ state: z.number() })

export function wasInReview(priorJson: unknown): boolean {
  if (typeof priorJson !== 'string') return false
  let parsed: unknown
  try {
    parsed = JSON.parse(priorJson)
  } catch {
    return false
  }
  const prior = priorStateSchema.safeParse(parsed)
  return prior.success && prior.data.state === State.Review
}

export function getDeckProgress(
  db: DatabaseSync,
  artifactId: string,
  cardCount: number,
  now: Date = new Date(),
): DeckProgressDto {
  const schedules = getDeckSchedules(db, artifactId, now)
  const stages = { new: 0, learning: 0, young: 0, mature: 0 }
  const dueAt: string[] = []
  const horizonMs = now.getTime() + UPCOMING_DAYS * DAY_MS
  for (let index = 0; index < cardCount; index++) {
    const schedule = schedules.get(index)
    if (!schedule || schedule.state === 'new') {
      stages.new += 1
      continue
    }
    if (schedule.state === 'review') {
      if (schedule.scheduledDays >= MATURE_INTERVAL_DAYS) stages.mature += 1
      else stages.young += 1
    } else {
      stages.learning += 1
    }
    if (Date.parse(schedule.dueAt) <= horizonMs) dueAt.push(schedule.dueAt)
  }
  dueAt.sort()

  // True retention: how often a card that had left learning was still remembered when it came back.
  const since = new Date(now.getTime() - RETENTION_WINDOW_DAYS * DAY_MS).toISOString()
  let reviews = 0
  let remembered = 0
  for (const row of db
    .prepare(
      `SELECT card_index, rating, prior_json FROM flashcard_reviews
       WHERE artifact_id = ? AND reviewed_at >= ?`,
    )
    .all(artifactId, since)) {
    if (Number(row.card_index) >= cardCount || !wasInReview(row.prior_json)) continue
    reviews += 1
    if (row.rating !== 'again') remembered += 1
  }

  return {
    stages,
    retention: { days: RETENTION_WINDOW_DAYS, reviews, remembered },
    upcoming: { days: UPCOMING_DAYS, dueAt },
  }
}

export function studiedCards(progress: DeckProgressDto): number {
  const { learning, young, mature } = progress.stages
  return learning + young + mature
}
