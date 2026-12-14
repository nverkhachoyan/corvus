import type { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { openMemoryDb } from '../store/db.ts'
import { getDeckProgress, studiedCards } from './deck-stats.ts'
import { reviewFlashcard } from './fsrs.ts'
import { saveArtifact } from './store.ts'

const NOW = new Date('2026-12-14T12:00:00.000Z')

function makeDeck(db: DatabaseSync, count: number): string {
  return saveArtifact(db, {
    kind: 'flashcards',
    title: 'Deck',
    scope: { query: 'test' },
    model: 'test-model',
    notebookId: 'default',
    threadId: null,
    provenance: [],
    payload: {
      cards: Array.from({ length: count }, (_, i) => ({
        front: `Front ${i + 1}`,
        back: `Back ${i + 1}`,
        citations: ['src:file.md#L1-2'],
      })),
    },
  })
}

function setSchedule(
  db: DatabaseSync,
  deckId: string,
  cardIndex: number,
  state: number,
  scheduledDays: number,
  dueAt: string,
): void {
  db.prepare(
    `INSERT INTO flashcard_schedule
       (artifact_id, card_index, state, due_at, scheduled_days, reps, updated_at)
     VALUES (?, ?, ?, ?, ?, 1, ?)`,
  ).run(deckId, cardIndex, state, dueAt, scheduledDays, NOW.toISOString())
}

let logged = 0
function logRating(
  db: DatabaseSync,
  deckId: string,
  cardIndex: number,
  rating: string,
  reviewedAt: string,
  priorState: number | null,
): void {
  logged += 1
  db.prepare(
    `INSERT INTO flashcard_reviews (id, artifact_id, card_index, rating, reviewed_at, prior_json)
     VALUES (?, ?, ?, ?, ?, ?)`,
  ).run(
    `r${logged}`,
    deckId,
    cardIndex,
    rating,
    reviewedAt,
    priorState === null ? null : JSON.stringify({ state: priorState }),
  )
}

describe('getDeckProgress', () => {
  let db: DatabaseSync

  beforeEach(() => {
    db = openMemoryDb()
  })

  afterEach(() => {
    db.close()
  })

  it('counts an untouched deck as all new with nothing to measure', () => {
    const deck = makeDeck(db, 3)
    const progress = getDeckProgress(db, deck, 3, NOW)
    expect(progress).toEqual({
      stages: { new: 3, learning: 0, young: 0, mature: 0 },
      retention: { days: 30, reviews: 0, remembered: 0 },
      upcoming: { days: 7, dueAt: [] },
    })
    expect(studiedCards(progress)).toBe(0)
  })

  it('sorts cards into stages and lists what comes due within a week', () => {
    const deck = makeDeck(db, 6)
    setSchedule(db, deck, 0, 1, 0, '2026-12-14T12:10:00.000Z')
    setSchedule(db, deck, 1, 3, 0, '2026-12-13T09:00:00.000Z')
    setSchedule(db, deck, 2, 2, 5, '2026-12-17T08:00:00.000Z')
    setSchedule(db, deck, 3, 2, 21, '2027-01-04T08:00:00.000Z')
    setSchedule(db, deck, 4, 2, 40, '2026-12-20T08:00:00.000Z')
    // A row left over from a card the deck no longer has.
    setSchedule(db, deck, 9, 2, 40, '2026-12-15T08:00:00.000Z')

    const progress = getDeckProgress(db, deck, 6, NOW)
    expect(progress.stages).toEqual({ new: 1, learning: 2, young: 1, mature: 2 })
    expect(progress.upcoming.dueAt).toEqual([
      '2026-12-13T09:00:00.000Z',
      '2026-12-14T12:10:00.000Z',
      '2026-12-17T08:00:00.000Z',
      '2026-12-20T08:00:00.000Z',
    ])
    expect(studiedCards(progress)).toBe(5)
  })

  it('measures retention only on cards that were in review, within the last 30 days', () => {
    const deck = makeDeck(db, 3)
    logRating(db, deck, 0, 'good', '2026-12-10T10:00:00.000Z', null)
    logRating(db, deck, 0, 'good', '2026-12-10T10:10:00.000Z', 1)
    logRating(db, deck, 0, 'again', '2026-12-12T10:00:00.000Z', 2)
    logRating(db, deck, 0, 'good', '2026-12-12T10:10:00.000Z', 3)
    logRating(db, deck, 1, 'good', '2026-12-13T10:00:00.000Z', 2)
    logRating(db, deck, 1, 'hard', '2026-12-14T10:00:00.000Z', 2)
    logRating(db, deck, 2, 'easy', '2026-11-01T10:00:00.000Z', 2)
    logRating(db, deck, 7, 'again', '2026-12-13T10:00:00.000Z', 2)

    expect(getDeckProgress(db, deck, 3, NOW).retention).toEqual({
      days: 30,
      reviews: 3,
      remembered: 2,
    })
  })

  it('reads the prior state the review log records for real ratings', () => {
    const deck = makeDeck(db, 1)
    reviewFlashcard(db, deck, 0, 'easy', new Date('2026-12-01T10:00:00.000Z'))
    reviewFlashcard(db, deck, 0, 'again', new Date('2026-12-12T10:00:00.000Z'))

    const progress = getDeckProgress(db, deck, 1, NOW)
    expect(progress.retention).toMatchObject({ reviews: 1, remembered: 0 })
    expect(progress.stages.learning).toBe(1)
  })
})
