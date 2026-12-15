import type { DueFlashcardDto, ReviewFlashcardResponse } from '@corvus/shared/artifacts'
import { describe, expect, it } from 'vitest'
import {
  applyDueRating,
  dropUndoHistory,
  formatFsrsInterval,
  formatNextDue,
  isChronicLapse,
  isDueSessionDone,
  isFinalUndoRefusal,
  revealDueCard,
  startDueSession,
  undoDueRating,
} from './dueQueue.logic.ts'

function makeDueCard(cardIndex: number, overrides: Partial<DueFlashcardDto> = {}): DueFlashcardDto {
  return {
    artifactId: 'd1',
    deckTitle: 'Syscalls',
    cardIndex,
    card: {
      front: `Front ${cardIndex}`,
      back: `Back ${cardIndex}`,
      citations: ['sysprog:src/io.c#L1-2'],
    },
    schedule: {
      artifactId: 'd1',
      cardIndex,
      state: 'new',
      dueAt: '2026-12-05T12:00:00.000Z',
      stability: 0,
      difficulty: 0,
      scheduledDays: 0,
      learningSteps: 0,
      reps: 0,
      lapses: 0,
      lastReviewAt: null,
      isDue: true,
    },
    previews: {
      again: { dueAt: '2026-12-05T12:01:00.000Z', intervalMs: 60_000 },
      hard: { dueAt: '2026-12-05T12:05:30.000Z', intervalMs: 330_000 },
      good: { dueAt: '2026-12-05T12:10:00.000Z', intervalMs: 600_000 },
      easy: { dueAt: '2026-12-13T12:00:00.000Z', intervalMs: 8 * 86_400_000 },
    },
    ...overrides,
  }
}

describe('dueQueue.logic', () => {
  it('advances cards on Good/Hard/Easy and re-queues cards on Again', () => {
    const c0 = makeDueCard(0)
    const c1 = makeDueCard(1)
    let session = startDueSession([c0, c1])
    expect(session.totalInitial).toBe(2)
    expect(session.completedCount).toBe(0)
    expect(isDueSessionDone(session)).toBe(false)

    session = revealDueCard(session)
    expect(session.revealed).toBe(true)

    const againUpdate: ReviewFlashcardResponse = {
      reviewId: 'r1',
      schedule: { ...c0.schedule, state: 'learning', reps: 1 },
      previews: {
        ...c0.previews,
        good: { dueAt: '2026-12-05T12:10:00.000Z', intervalMs: 600_000 },
      },
    }
    session = applyDueRating(session, 'again', againUpdate)
    expect(session.revealed).toBe(false)
    expect(session.completedCount).toBe(0)
    expect(session.counts.again).toBe(1)
    expect(session.queue.map((c) => c.cardIndex)).toEqual([1, 0])
    expect(session.queue[1]?.schedule.state).toBe('learning')

    // Complete card 1 with Good
    session = applyDueRating(session, 'good', {
      reviewId: 'r2',
      schedule: { ...c1.schedule, state: 'learning', reps: 1 },
      previews: c1.previews,
    })
    expect(session.completedCount).toBe(1)
    expect(session.counts.good).toBe(1)
    expect(session.queue.map((c) => c.cardIndex)).toEqual([0])

    // Complete re-queued card 0 with Easy
    session = applyDueRating(session, 'easy', {
      reviewId: 'r3',
      schedule: { ...c0.schedule, state: 'review', reps: 2 },
      previews: c0.previews,
    })
    expect(session.completedCount).toBe(2)
    expect(session.counts.easy).toBe(1)
    expect(isDueSessionDone(session)).toBe(true)
  })

  it('formats FSRS interval previews and next-due countdowns', () => {
    expect(formatFsrsInterval(15_000)).toBe('< 1m')
    expect(formatFsrsInterval(60_000)).toBe('1m')
    expect(formatFsrsInterval(600_000)).toBe('10m')
    expect(formatFsrsInterval(3 * 3_600_000)).toBe('3h')
    expect(formatFsrsInterval(4 * 86_400_000)).toBe('4d')
    expect(formatFsrsInterval(60 * 86_400_000)).toBe('2mo')
    expect(formatFsrsInterval(400 * 86_400_000)).toBe('1y')

    const now = Date.parse('2026-12-05T12:00:00.000Z')
    expect(formatNextDue(null, now)).toBeNull()
    expect(formatNextDue('2026-12-05T12:00:30.000Z', now)).toBe('soon')
    expect(formatNextDue('2026-12-05T12:10:00.000Z', now)).toBe('in 10m')
    expect(formatNextDue('2026-12-09T12:00:00.000Z', now)).toBe('in 4d')
  })

  it('undoes ratings one at a time back to the card with its answer showing', () => {
    const c0 = makeDueCard(0)
    const c1 = makeDueCard(1)
    const start = revealDueCard(startDueSession([c0, c1]))
    expect(undoDueRating(start)).toBe(start)

    const afterAgain = applyDueRating(start, 'again', {
      reviewId: 'r1',
      schedule: { ...c0.schedule, state: 'learning', reps: 1 },
      previews: c0.previews,
    })
    const afterGood = applyDueRating(revealDueCard(afterAgain), 'good', {
      reviewId: 'r2',
      schedule: { ...c1.schedule, state: 'learning', reps: 1 },
      previews: c1.previews,
    })
    expect(afterGood.lastRating).toMatchObject({
      reviewId: 'r2',
      artifactId: 'd1',
      cardIndex: 1,
      rating: 'good',
    })

    const undoneOnce = undoDueRating(afterGood)
    expect(undoneOnce.queue.map((c) => c.cardIndex)).toEqual([1, 0])
    expect(undoneOnce.revealed).toBe(true)
    expect(undoneOnce.completedCount).toBe(0)
    expect(undoneOnce.counts).toEqual({ again: 1, hard: 0, good: 0, easy: 0 })
    expect(undoneOnce.lastRating?.reviewId).toBe('r1')

    const undoneTwice = undoDueRating(undoneOnce)
    expect(undoneTwice).toEqual(start)
    expect(undoneTwice.queue[0]?.schedule.reps).toBe(0)
  })

  it('lists cards rated Again once, in first-miss order, with their latest schedule', () => {
    const c0 = makeDueCard(0)
    const c1 = makeDueCard(1)
    const c2 = makeDueCard(2)
    const rate = (
      session: ReturnType<typeof startDueSession>,
      rating: 'again' | 'good',
      reviewId: string,
      lapses: number,
    ) => {
      const current = session.queue[0]
      if (!current) throw new Error('empty queue')
      return applyDueRating(revealDueCard(session), rating, {
        reviewId,
        schedule: { ...current.schedule, state: 'relearning', lapses },
        previews: current.previews,
      })
    }

    let session = startDueSession([c0, c1, c2])
    session = rate(session, 'good', 'r1', 0)
    expect(session.missed).toEqual([])
    session = rate(session, 'again', 'r2', 1)
    session = rate(session, 'again', 'r3', 4)
    expect(session.missed.map((m) => m.cardIndex)).toEqual([1, 2])

    session = rate(session, 'again', 'r4', 2)
    expect(session.missed.map((m) => [m.cardIndex, m.schedule.lapses])).toEqual([
      [1, 2],
      [2, 4],
    ])

    const beforeLast = session
    session = rate(session, 'good', 'r5', 2)
    expect(session.missed.map((m) => [m.cardIndex, m.schedule.lapses])).toEqual([
      [1, 2],
      [2, 2],
    ])
    expect(undoDueRating(session).missed).toEqual(revealDueCard(beforeLast).missed)

    const firstMiss = undoDueRating(undoDueRating(undoDueRating(session)))
    expect(firstMiss.missed.map((m) => m.cardIndex)).toEqual([1])
    expect(undoDueRating(firstMiss).missed).toEqual([])
  })

  it('treats three or more lapses as a card that keeps slipping', () => {
    expect(isChronicLapse(2)).toBe(false)
    expect(isChronicLapse(3)).toBe(true)
  })
})

describe('dropUndoHistory', () => {
  it('keeps the queue and progress but forgets every undo step', () => {
    const c0 = makeDueCard(0)
    const c1 = makeDueCard(1)
    const start = revealDueCard(startDueSession([c0, c1]))
    expect(dropUndoHistory(start)).toBe(start)
    const afterGood = applyDueRating(start, 'good', {
      reviewId: 'r1',
      schedule: { ...c0.schedule, state: 'learning', reps: 1 },
      previews: c0.previews,
    })
    const dropped = dropUndoHistory(afterGood)
    expect(dropped.lastRating).toBeNull()
    expect(dropped.queue).toBe(afterGood.queue)
    expect(dropped.completedCount).toBe(1)
    expect(undoDueRating(dropped)).toBe(dropped)
  })

  it('treats only 409 and 404 as refusals that can never succeed', () => {
    expect(isFinalUndoRefusal(409)).toBe(true)
    expect(isFinalUndoRefusal(404)).toBe(true)
    expect(isFinalUndoRefusal(500)).toBe(false)
    expect(isFinalUndoRefusal(null)).toBe(false)
  })
})
