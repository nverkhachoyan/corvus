import type {
  DueFlashcardDto,
  FsrsCardState,
  FsrsRating,
  ReviewFlashcardResponse,
} from '@corvus/shared/artifacts'

type DueRatingStep = {
  reviewId: string
  artifactId: string
  cardIndex: number
  rating: FsrsRating
  before: DueSession
}

export type DueSession = {
  queue: DueFlashcardDto[]
  revealed: boolean
  completedCount: number
  totalInitial: number
  counts: Record<FsrsRating, number>
  // Cards rated Again this session, in first-miss order, each with its latest schedule.
  missed: DueFlashcardDto[]
  lastRating: DueRatingStep | null
}

const CHRONIC_LAPSES = 3

export function isChronicLapse(lapses: number): boolean {
  return lapses >= CHRONIC_LAPSES
}

function sameCard(a: DueFlashcardDto, b: DueFlashcardDto): boolean {
  return a.artifactId === b.artifactId && a.cardIndex === b.cardIndex
}

function recordMiss(missed: readonly DueFlashcardDto[], item: DueFlashcardDto): DueFlashcardDto[] {
  const at = missed.findIndex((m) => sameCard(m, item))
  if (at === -1) return [...missed, item]
  return missed.map((m, i) => (i === at ? item : m))
}

export function startDueSession(items: readonly DueFlashcardDto[]): DueSession {
  return {
    queue: [...items],
    revealed: false,
    completedCount: 0,
    totalInitial: items.length,
    counts: { again: 0, hard: 0, good: 0, easy: 0 },
    missed: [],
    lastRating: null,
  }
}

export function revealDueCard(session: DueSession): DueSession {
  if (session.queue.length === 0 || session.revealed) return session
  return { ...session, revealed: true }
}

export function applyDueRating(
  session: DueSession,
  rating: FsrsRating,
  updated: ReviewFlashcardResponse,
): DueSession {
  const [current, ...rest] = session.queue
  if (!current) return session
  const counts: Record<FsrsRating, number> = {
    ...session.counts,
    [rating]: session.counts[rating] + 1,
  }
  const lastRating: DueRatingStep = {
    reviewId: updated.reviewId,
    artifactId: current.artifactId,
    cardIndex: current.cardIndex,
    rating,
    before: { ...session, revealed: true },
  }
  const rated: DueFlashcardDto = {
    ...current,
    schedule: updated.schedule,
    previews: updated.previews,
  }
  const wasMissed = session.missed.some((m) => sameCard(m, current))
  const missed =
    rating === 'again' || wasMissed ? recordMiss(session.missed, rated) : session.missed
  if (rating === 'again') {
    return {
      ...session,
      queue: [...rest, rated],
      revealed: false,
      counts,
      missed,
      lastRating,
    }
  }
  return {
    ...session,
    queue: rest,
    revealed: false,
    completedCount: session.completedCount + 1,
    counts,
    missed,
    lastRating,
  }
}

// Steps back to the session as it was when the undone card's answer was showing.
export function undoDueRating(session: DueSession): DueSession {
  return session.lastRating?.before ?? session
}

// The server refused an undo, so no earlier step can be undone either: each would bring back a
// session that still has the refused rating's card in it.
export function dropUndoHistory(session: DueSession): DueSession {
  return session.lastRating ? { ...session, lastRating: null } : session
}

/** A refused undo (409 rated or changed since, 404 deck gone) can never succeed later. */
export function isFinalUndoRefusal(status: number | null): boolean {
  return status === 409 || status === 404
}

export const UNDO_REFUSED_MESSAGE =
  "That rating can't be undone anymore: the card was rated or changed somewhere else since."

export function isDueSessionDone(session: DueSession): boolean {
  return session.queue.length === 0
}

export const STATE_LABELS: Record<FsrsCardState, string> = {
  new: 'New',
  learning: 'Learning',
  review: 'Review',
  relearning: 'Relearning',
}

type DurationFormatLike = {
  format(duration: {
    years?: number
    months?: number
    days?: number
    hours?: number
    minutes?: number
  }): string
}

function narrowDuration(parts: {
  years?: number
  months?: number
  days?: number
  hours?: number
  minutes?: number
}): string | null {
  const intlRecord = Intl as unknown as Record<string, unknown>
  const Ctor = intlRecord.DurationFormat
  if (typeof Ctor !== 'function') return null
  try {
    const fmt = new (Ctor as new (locale: string, opts: { style: 'narrow' }) => DurationFormatLike)(
      'en',
      { style: 'narrow' },
    )
    return fmt.format(parts)
  } catch {
    return null
  }
}

const MINUTE_MS = 60_000
const HOUR_MS = 60 * MINUTE_MS
const DAY_MS = 24 * HOUR_MS
const MONTH_MS = 30 * DAY_MS
const YEAR_MS = 365 * DAY_MS

export function formatFsrsInterval(intervalMs: number): string {
  if (intervalMs < MINUTE_MS) return '< 1m'
  if (intervalMs < HOUR_MS) {
    const minutes = Math.round(intervalMs / MINUTE_MS)
    return narrowDuration({ minutes }) ?? `${minutes}m`
  }
  if (intervalMs < DAY_MS) {
    const hours = Math.round(intervalMs / HOUR_MS)
    return narrowDuration({ hours }) ?? `${hours}h`
  }
  if (intervalMs < MONTH_MS) {
    const days = Math.round(intervalMs / DAY_MS)
    return narrowDuration({ days }) ?? `${days}d`
  }
  if (intervalMs < YEAR_MS) {
    const months = Math.max(1, Math.round(intervalMs / MONTH_MS))
    return `${months}mo`
  }
  const years = Math.max(1, Math.round(intervalMs / YEAR_MS))
  return narrowDuration({ years }) ?? `${years}y`
}

export function formatNextDue(dueAt: string | null, nowMs: number = Date.now()): string | null {
  if (!dueAt) return null
  const dueMs = Date.parse(dueAt)
  if (Number.isNaN(dueMs)) return null
  const delta = dueMs - nowMs
  if (delta <= MINUTE_MS) return 'soon'
  return `in ${formatFsrsInterval(delta)}`
}
