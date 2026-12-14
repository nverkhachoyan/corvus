import type { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createNotebook } from '../notebooks/notebooks.ts'
import { openMemoryDb } from '../store/db.ts'
import {
  getCardSchedule,
  getDeckDueSummary,
  getDeckReviewLog,
  getNotebookDeckDueSummaries,
  getNotebookDueQueue,
  matchRegeneratedCards,
  ReviewUndoConflictError,
  reviewFlashcard,
  undoFlashcardReview,
} from './fsrs.ts'
import { saveArtifact, updateArtifact } from './store.ts'

function makeDeck(
  db: DatabaseSync,
  options: { notebookId?: string; title?: string; count?: number } = {},
): string {
  const count = options.count ?? 2
  const cards = Array.from({ length: count }, (_, i) => ({
    front: `Front ${i + 1}`,
    back: `Back ${i + 1}`,
    citations: ['src:file.md#L1-2'],
  }))
  return saveArtifact(db, {
    kind: 'flashcards',
    title: options.title ?? 'Test deck',
    scope: { query: 'test' },
    model: 'test-model',
    notebookId: options.notebookId ?? 'default',
    threadId: null,
    provenance: [],
    payload: { cards },
  })
}

describe('flashcard FSRS scheduling', () => {
  let db: DatabaseSync

  beforeEach(() => {
    db = openMemoryDb()
  })

  afterEach(() => {
    db.close()
  })

  it('treats unreviewed cards as New and immediately due', () => {
    const deckId = makeDeck(db, { count: 2 })
    const now = new Date('2026-12-05T12:00:00.000Z')

    const schedule = getCardSchedule(db, deckId, 0, now)
    expect(schedule.state).toBe('new')
    expect(schedule.reps).toBe(0)
    expect(schedule.lapses).toBe(0)
    expect(schedule.lastReviewAt).toBeNull()
    expect(schedule.isDue).toBe(true)

    const queue = getNotebookDueQueue(db, 'default', now)
    expect(queue.dueCount).toBe(2)
    expect(queue.newCount).toBe(2)
    expect(queue.learningCount).toBe(0)
    expect(queue.reviewCount).toBe(0)
    expect(queue.totalCards).toBe(2)
    expect(queue.nextDueAt).toBeNull()
    expect(queue.items.map((item) => item.cardIndex)).toEqual([0, 1])
    expect(queue.items[0]?.previews.easy.intervalMs).toBeGreaterThan(
      queue.items[0]?.previews.good.intervalMs ?? 0,
    )
  })

  it('persists FSRS state in SQLite and schedules future reviews', () => {
    const deckId = makeDeck(db, { count: 2 })
    const t0 = new Date('2026-12-05T12:00:00.000Z')

    // Rating Easy graduates card 0 directly into Review days ahead.
    const r0 = reviewFlashcard(db, deckId, 0, 'easy', t0)
    expect(r0.schedule.state).toBe('review')
    expect(r0.schedule.reps).toBe(1)
    expect(r0.schedule.lapses).toBe(0)
    expect(r0.schedule.lastReviewAt).toBe(t0.toISOString())
    expect(r0.schedule.scheduledDays).toBeGreaterThan(0)
    expect(r0.schedule.isDue).toBe(false)

    // Reloading from SQLite returns the persisted FSRS state.
    const reloaded = getCardSchedule(db, deckId, 0, t0)
    expect(reloaded).toEqual(r0.schedule)

    // Card 1 is still new and due; card 0 is scheduled in the future.
    const qAfter0 = getNotebookDueQueue(db, 'default', t0)
    expect(qAfter0.dueCount).toBe(1)
    expect(qAfter0.items.map((i) => i.cardIndex)).toEqual([1])
    expect(qAfter0.nextDueAt).toBe(r0.schedule.dueAt)

    // Rating Good on card 1 schedules a short learning step.
    const r1 = reviewFlashcard(db, deckId, 1, 'good', t0)
    expect(r1.schedule.state).toBe('learning')
    expect(r1.schedule.reps).toBe(1)
    expect(Date.parse(r1.schedule.dueAt)).toBeGreaterThan(t0.getTime())

    // Right at t0, nothing is due and nextDueAt is card 1's earlier learning due time.
    const qCaughtUp = getNotebookDueQueue(db, 'default', t0)
    expect(qCaughtUp.dueCount).toBe(0)
    expect(qCaughtUp.nextDueAt).toBe(r1.schedule.dueAt)

    // Once time advances past card 1's learning due time, it becomes due again.
    const tLater = new Date(Date.parse(r1.schedule.dueAt) + 1000)
    const qDueAgain = getNotebookDueQueue(db, 'default', tLater)
    expect(qDueAgain.dueCount).toBe(1)
    expect(qDueAgain.learningCount).toBe(1)
    expect(qDueAgain.items[0]?.cardIndex).toBe(1)
  })

  it('tracks lapses and transitions review cards to relearning on Again', () => {
    const deckId = makeDeck(db, { count: 1 })
    const t0 = new Date('2026-12-05T12:00:00.000Z')

    const graduated = reviewFlashcard(db, deckId, 0, 'easy', t0)
    expect(graduated.schedule.state).toBe('review')

    const dueTime = new Date(Date.parse(graduated.schedule.dueAt) + 60_000)
    const lapsed = reviewFlashcard(db, deckId, 0, 'again', dueTime)
    expect(lapsed.schedule.state).toBe('relearning')
    expect(lapsed.schedule.lapses).toBe(1)
    expect(lapsed.schedule.reps).toBe(2)
  })

  it('orders due queue: learning/relearning first, then overdue review, then new', () => {
    const deckId = makeDeck(db, { count: 3 })
    const t0 = new Date('2026-12-05T12:00:00.000Z')

    // Card 0: Easy -> Review (due in several days)
    const c0 = reviewFlashcard(db, deckId, 0, 'easy', t0)
    // Card 1: Again -> Learning (due in 1m)
    reviewFlashcard(db, deckId, 1, 'again', t0)
    // Card 2: untouched -> New

    // Fast forward past card 0's due date so all three are due.
    const tFuture = new Date(Date.parse(c0.schedule.dueAt) + 3_600_000)
    const queue = getNotebookDueQueue(db, 'default', tFuture)
    expect(queue.dueCount).toBe(3)
    expect(queue.learningCount).toBe(1)
    expect(queue.reviewCount).toBe(1)
    expect(queue.newCount).toBe(1)
    expect(queue.items.map((item) => item.cardIndex)).toEqual([1, 0, 2])
  })

  it('scopes due queues and summaries by notebook and optional artifactId', () => {
    createNotebook(db, { name: 'Other', id: 'other' })
    const d1 = makeDeck(db, { notebookId: 'default', title: 'Deck A', count: 2 })
    const d2 = makeDeck(db, { notebookId: 'default', title: 'Deck B', count: 1 })
    makeDeck(db, { notebookId: 'other', title: 'Other Deck', count: 3 })
    const now = new Date('2026-12-05T12:00:00.000Z')

    reviewFlashcard(db, d1, 0, 'easy', now)

    const allDefault = getNotebookDueQueue(db, 'default', now)
    expect(allDefault.totalCards).toBe(3)
    expect(allDefault.dueCount).toBe(2)

    const onlyD1 = getNotebookDueQueue(db, 'default', now, { artifactId: d1 })
    expect(onlyD1.totalCards).toBe(2)
    expect(onlyD1.dueCount).toBe(1)
    expect(onlyD1.items[0]?.artifactId).toBe(d1)
    expect(onlyD1.items[0]?.cardIndex).toBe(1)

    const summaryD1 = getDeckDueSummary(db, d1, 2, now)
    expect(summaryD1.dueCount).toBe(1)
    expect(summaryD1.nextDueAt).not.toBeNull()

    const summaries = getNotebookDeckDueSummaries(db, 'default', now)
    expect(summaries.get(d1)?.dueCount).toBe(1)
    expect(summaries.get(d2)?.dueCount).toBe(1)
    expect(summaries.size).toBe(2)
  })

  it('rejects invalid artifacts, quizzes, and out-of-range card indices', () => {
    const deckId = makeDeck(db, { count: 1 })
    const quizId = saveArtifact(db, {
      kind: 'quiz',
      title: 'Quiz',
      scope: { query: 'test' },
      model: 'test-model',
      notebookId: 'default',
      threadId: null,
      provenance: [],
      payload: {
        questions: [
          {
            prompt: 'Q?',
            choices: ['A', 'B'],
            answer: 0,
            explanation: 'Because A.',
            citations: ['src:file.md#L1-2'],
          },
        ],
      },
    })

    expect(() => reviewFlashcard(db, 'missing', 0, 'good')).toThrow(/Artifact not found/)
    expect(() => reviewFlashcard(db, quizId, 0, 'good')).toThrow(/not a flashcard deck/)
    expect(() => reviewFlashcard(db, deckId, -1, 'good')).toThrow(/out of range/)
    expect(() => reviewFlashcard(db, deckId, 1, 'good')).toThrow(/out of range/)
  })

  it('matches regenerated cards by exact front, fuzzy front, and leaves new cards unmapped', () => {
    const oldCards = [
      { front: 'What does EINTR mean?' },
      { front: 'What does O_CLOEXEC do on open()?' },
      { front: 'Removed legacy concept' },
    ]
    const newCards = [
      { front: '  what does O_CLOEXEC do on open() and exec()?  ' },
      { front: 'What does EINTR mean?' },
      { front: 'Brand new epoll edge-triggered question' },
    ]
    const mapping = matchRegeneratedCards(oldCards, newCards)
    // Exact match: new[1] -> old[0]
    expect(mapping.get(1)).toBe(0)
    // Fuzzy token overlap match: new[0] -> old[1]
    expect(mapping.get(0)).toBe(1)
    // Brand new card: unmapped
    expect(mapping.has(2)).toBe(false)
  })

  it('logs each rating and undoes the newest one back to the exact prior state', () => {
    const deckId = makeDeck(db, { count: 1 })
    const t0 = new Date('2026-12-05T12:00:00.000Z')
    const t1 = new Date('2026-12-09T12:00:00.000Z')
    const scheduleRow = () =>
      db.prepare('SELECT * FROM flashcard_schedule WHERE artifact_id = ?').get(deckId)

    const first = reviewFlashcard(db, deckId, 0, 'good', t0)
    const afterFirst = scheduleRow()
    const second = reviewFlashcard(db, deckId, 0, 'again', t1)
    expect(getDeckReviewLog(db, deckId).get(0)).toEqual([
      { rating: 'good', reviewedAt: t0.toISOString() },
      { rating: 'again', reviewedAt: t1.toISOString() },
    ])

    expect(() => undoFlashcardReview(db, deckId, 0, first.reviewId, t1)).toThrow(
      ReviewUndoConflictError,
    )
    const restored = undoFlashcardReview(db, deckId, 0, second.reviewId, t1)
    expect(scheduleRow()).toEqual(afterFirst)
    expect(restored.schedule.reps).toBe(1)
    expect(restored.schedule.lapses).toBe(0)
  })

  it('returns an undone first rating to New with no schedule row', () => {
    const deckId = makeDeck(db, { count: 1 })
    const now = new Date('2026-12-05T12:00:00.000Z')
    const { reviewId } = reviewFlashcard(db, deckId, 0, 'easy', now)
    undoFlashcardReview(db, deckId, 0, reviewId, now)
    expect(getCardSchedule(db, deckId, 0, now).state).toBe('new')
    expect(getDeckReviewLog(db, deckId).size).toBe(0)
    expect(() => undoFlashcardReview(db, deckId, 0, reviewId, now)).toThrow(ReviewUndoConflictError)
  })

  it('moves review log rows with their card when a deck is regenerated', () => {
    const deckId = makeDeck(db, { count: 2 })
    const now = new Date('2026-12-05T12:00:00.000Z')
    reviewFlashcard(db, deckId, 0, 'again', now)
    reviewFlashcard(db, deckId, 1, 'good', now)
    updateArtifact(db, deckId, {
      kind: 'flashcards',
      title: 'Test deck',
      scope: { query: 'test' },
      model: 'test-model',
      threadId: null,
      provenance: [],
      payload: {
        cards: [
          { front: 'Something new', back: 'B', citations: ['src:file.md#L1-2'] },
          { front: 'Front 2', back: 'B', citations: ['src:file.md#L1-2'] },
        ],
      },
    })
    const log = getDeckReviewLog(db, deckId)
    expect([...log.keys()]).toEqual([1])
    expect(log.get(1)?.map((r) => r.rating)).toEqual(['good'])
  })
})
