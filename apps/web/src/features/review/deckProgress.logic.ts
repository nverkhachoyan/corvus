import type { DeckProgressDto } from '@corvus/shared/artifacts'

const LOW_RETENTION = 0.8
const MIN_RETENTION_REVIEWS = 10

export type ForecastDay = { key: string; label: string; count: number }

export type StageKey = keyof DeckProgressDto['stages']

const STAGE_LABELS: Record<StageKey, string> = {
  new: 'New',
  learning: 'Learning',
  young: 'Young',
  mature: 'Mature',
}

export function hasStudied(progress: DeckProgressDto): boolean {
  const { learning, young, mature } = progress.stages
  return learning + young + mature > 0
}

export function stageParts(
  progress: DeckProgressDto,
): { key: StageKey; label: string; count: number }[] {
  return (Object.keys(STAGE_LABELS) as StageKey[]).map((key) => ({
    key,
    label: STAGE_LABELS[key],
    count: progress.stages[key],
  }))
}

function startOfDay(date: Date): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate())
}

function addDays(date: Date, days: number): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() + days)
}

/**
 * Cards coming due on each of the next `days` local days. Overdue cards and new cards (which
 * spaced review offers right away) count toward today.
 */
export function forecastDays(progress: DeckProgressDto, now: Date): ForecastDay[] {
  const today = startOfDay(now)
  const days = Array.from({ length: progress.upcoming.days }, (_, offset) => {
    const day = addDays(today, offset)
    return {
      key: `${day.getFullYear()}-${day.getMonth() + 1}-${day.getDate()}`,
      label:
        offset === 0
          ? 'Today'
          : offset === 1
            ? 'Tmrw'
            : day.toLocaleDateString(undefined, { weekday: 'short' }),
      count: offset === 0 ? progress.stages.new : 0,
    }
  })
  const ends = days.map((_, offset) => addDays(today, offset + 1).getTime())
  for (const dueAt of progress.upcoming.dueAt) {
    const ms = Date.parse(dueAt)
    const index = ends.findIndex((end) => ms < end)
    const day = index === -1 ? undefined : days[index]
    if (day) day.count += 1
  }
  return days
}

export type RetentionSummary =
  | { kind: 'none'; days: number }
  | { kind: 'measured'; days: number; percent: number; reviews: number; low: boolean }

export function retentionSummary(progress: DeckProgressDto): RetentionSummary {
  const { reviews, remembered, days } = progress.retention
  if (reviews === 0) return { kind: 'none', days }
  const share = remembered / reviews
  return {
    kind: 'measured',
    days,
    percent: Math.round(share * 100),
    reviews,
    low: reviews >= MIN_RETENTION_REVIEWS && share < LOW_RETENTION,
  }
}
