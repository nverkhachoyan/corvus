import { randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import type {
  DueFlashcardDto,
  DueQueueDto,
  Flashcard,
  FlashcardRatingPreviewsDto,
  FlashcardScheduleDto,
  FsrsCardState,
  FsrsRating,
  ReviewFlashcardResponse,
  UndoFlashcardReviewResponse,
} from '@corvus/shared/artifacts'
import { FSRS_RATINGS } from '@corvus/shared/artifacts'
import { type Card, createEmptyCard, fsrs, type Grade, Rating, State } from 'ts-fsrs'
import { z } from 'zod'
import { flashcardsPayloadSchema } from './schemas.ts'
import { getArtifact } from './store.ts'

const scheduler = fsrs({ enable_fuzz: false, enable_short_term: true })

const RATING_TO_GRADE: Record<FsrsRating, Grade> = {
  again: Rating.Again,
  hard: Rating.Hard,
  good: Rating.Good,
  easy: Rating.Easy,
}

const STATE_NAMES: Record<State, FsrsCardState> = {
  [State.New]: 'new',
  [State.Learning]: 'learning',
  [State.Review]: 'review',
  [State.Relearning]: 'relearning',
}

type ScheduleRow = {
  artifactId: string
  cardIndex: number
  card: Card
}

function str(row: Record<string, unknown>, key: string): string {
  const value = row[key]
  if (typeof value !== 'string') throw new Error(`Expected string column ${key}`)
  return value
}

function strOrNull(row: Record<string, unknown>, key: string): string | null {
  const value = row[key]
  return typeof value === 'string' ? value : null
}

function num(row: Record<string, unknown>, key: string): number {
  const value = row[key]
  if (typeof value === 'number') return value
  if (typeof value === 'bigint') return Number(value)
  throw new Error(`Expected number column ${key}`)
}

function parseState(value: number): State {
  if (
    value === State.New ||
    value === State.Learning ||
    value === State.Review ||
    value === State.Relearning
  ) {
    return value
  }
  throw new Error(`Invalid FSRS state: ${value}`)
}

function rowToSchedule(row: Record<string, unknown>): ScheduleRow {
  const lastReviewIso = strOrNull(row, 'last_review_at')
  const card: Card = {
    due: new Date(str(row, 'due_at')),
    stability: num(row, 'stability'),
    difficulty: num(row, 'difficulty'),
    scheduled_days: num(row, 'scheduled_days'),
    learning_steps: num(row, 'learning_steps'),
    reps: num(row, 'reps'),
    lapses: num(row, 'lapses'),
    state: parseState(num(row, 'state')),
    last_review: lastReviewIso ? new Date(lastReviewIso) : undefined,
  }
  return {
    artifactId: str(row, 'artifact_id'),
    cardIndex: num(row, 'card_index'),
    card,
  }
}

function isCardDue(card: Card, nowMs: number): boolean {
  return card.state === State.New || card.due.getTime() <= nowMs
}

function toScheduleDto(
  artifactId: string,
  cardIndex: number,
  card: Card,
  nowMs: number,
): FlashcardScheduleDto {
  return {
    artifactId,
    cardIndex,
    state: STATE_NAMES[card.state],
    dueAt: card.due.toISOString(),
    stability: card.stability,
    difficulty: card.difficulty,
    scheduledDays: card.scheduled_days,
    learningSteps: card.learning_steps,
    reps: card.reps,
    lapses: card.lapses,
    lastReviewAt: card.last_review ? card.last_review.toISOString() : null,
    isDue: isCardDue(card, nowMs),
  }
}

function previewCardRatings(card: Card, now: Date = new Date()): FlashcardRatingPreviewsDto {
  const outcomes = scheduler.repeat(card, now)
  const nowMs = now.getTime()
  const entry = (grade: Grade) => {
    const due = outcomes[grade].card.due
    return {
      dueAt: due.toISOString(),
      intervalMs: Math.max(0, due.getTime() - nowMs),
    }
  }
  return {
    again: entry(Rating.Again),
    hard: entry(Rating.Hard),
    good: entry(Rating.Good),
    easy: entry(Rating.Easy),
  }
}

function loadCardRow(db: DatabaseSync, artifactId: string, cardIndex: number): Card | null {
  const row = db
    .prepare('SELECT * FROM flashcard_schedule WHERE artifact_id = ? AND card_index = ?')
    .get(artifactId, cardIndex)
  return row ? rowToSchedule(row).card : null
}

export function getCardSchedule(
  db: DatabaseSync,
  artifactId: string,
  cardIndex: number,
  now: Date = new Date(),
): FlashcardScheduleDto {
  const card = loadCardRow(db, artifactId, cardIndex) ?? createEmptyCard(now)
  return toScheduleDto(artifactId, cardIndex, card, now.getTime())
}

export function getDeckSchedules(
  db: DatabaseSync,
  artifactId: string,
  now: Date = new Date(),
): Map<number, FlashcardScheduleDto> {
  const out = new Map<number, FlashcardScheduleDto>()
  for (const row of db
    .prepare('SELECT * FROM flashcard_schedule WHERE artifact_id = ?')
    .all(artifactId)
    .map(rowToSchedule)) {
    out.set(row.cardIndex, toScheduleDto(artifactId, row.cardIndex, row.card, now.getTime()))
  }
  return out
}

const scheduleSnapshotSchema = z.object({
  state: z.number().int(),
  due_at: z.string(),
  stability: z.number(),
  difficulty: z.number(),
  scheduled_days: z.number(),
  learning_steps: z.number(),
  reps: z.number(),
  lapses: z.number(),
  last_review_at: z.string().nullable(),
  updated_at: z.string(),
})

type ScheduleSnapshot = z.infer<typeof scheduleSnapshotSchema>

function snapshotOf(row: Record<string, unknown>): ScheduleSnapshot {
  return {
    state: num(row, 'state'),
    due_at: str(row, 'due_at'),
    stability: num(row, 'stability'),
    difficulty: num(row, 'difficulty'),
    scheduled_days: num(row, 'scheduled_days'),
    learning_steps: num(row, 'learning_steps'),
    reps: num(row, 'reps'),
    lapses: num(row, 'lapses'),
    last_review_at: strOrNull(row, 'last_review_at'),
    updated_at: str(row, 'updated_at'),
  }
}

function snapshotOfCard(card: Card, updatedAt: string): ScheduleSnapshot {
  return {
    state: card.state,
    due_at: card.due.toISOString(),
    stability: card.stability,
    difficulty: card.difficulty,
    scheduled_days: card.scheduled_days,
    learning_steps: card.learning_steps,
    reps: card.reps,
    lapses: card.lapses,
    last_review_at: card.last_review ? card.last_review.toISOString() : null,
    updated_at: updatedAt,
  }
}

function writeSchedule(
  db: DatabaseSync,
  artifactId: string,
  cardIndex: number,
  s: ScheduleSnapshot,
): void {
  db.prepare(
    `INSERT INTO flashcard_schedule
       (artifact_id, card_index, state, due_at, stability, difficulty, scheduled_days,
        learning_steps, reps, lapses, last_review_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(artifact_id, card_index) DO UPDATE SET
       state = excluded.state,
       due_at = excluded.due_at,
       stability = excluded.stability,
       difficulty = excluded.difficulty,
       scheduled_days = excluded.scheduled_days,
       learning_steps = excluded.learning_steps,
       reps = excluded.reps,
       lapses = excluded.lapses,
       last_review_at = excluded.last_review_at,
       updated_at = excluded.updated_at`,
  ).run(
    artifactId,
    cardIndex,
    s.state,
    s.due_at,
    s.stability,
    s.difficulty,
    s.scheduled_days,
    s.learning_steps,
    s.reps,
    s.lapses,
    s.last_review_at,
    s.updated_at,
  )
}

function inTransaction<T>(db: DatabaseSync, run: () => T): T {
  db.exec('BEGIN')
  try {
    const result = run()
    db.exec('COMMIT')
    return result
  } catch (err) {
    db.exec('ROLLBACK')
    throw err
  }
}

export function reviewFlashcard(
  db: DatabaseSync,
  artifactId: string,
  cardIndex: number,
  rating: FsrsRating,
  now: Date = new Date(),
): ReviewFlashcardResponse {
  const artifact = getArtifact(db, artifactId)
  if (!artifact) throw new Error(`Artifact not found: ${artifactId}`)
  if (artifact.kind !== 'flashcards') {
    throw new Error(`Artifact is not a flashcard deck: ${artifactId}`)
  }
  if (!Number.isInteger(cardIndex) || cardIndex < 0 || cardIndex >= artifact.payload.cards.length) {
    throw new Error(`Card index out of range: ${cardIndex}`)
  }

  const priorRow = db
    .prepare('SELECT * FROM flashcard_schedule WHERE artifact_id = ? AND card_index = ?')
    .get(artifactId, cardIndex)
  const current = priorRow ? rowToSchedule(priorRow).card : createEmptyCard(now)
  const nextCard = scheduler.next(current, now, RATING_TO_GRADE[rating]).card
  const reviewId = randomUUID()

  inTransaction(db, () => {
    writeSchedule(db, artifactId, cardIndex, snapshotOfCard(nextCard, now.toISOString()))
    db.prepare(
      `INSERT INTO flashcard_reviews (id, artifact_id, card_index, rating, reviewed_at, prior_json)
       VALUES (?, ?, ?, ?, ?, ?)`,
    ).run(
      reviewId,
      artifactId,
      cardIndex,
      rating,
      now.toISOString(),
      priorRow ? JSON.stringify(snapshotOf(priorRow)) : null,
    )
  })

  return {
    reviewId,
    schedule: toScheduleDto(artifactId, cardIndex, nextCard, now.getTime()),
    previews: previewCardRatings(nextCard, now),
  }
}

export class ReviewUndoConflictError extends Error {}

// Only a card's newest rating can be undone: restoring an older snapshot would erase later ones.
export function undoFlashcardReview(
  db: DatabaseSync,
  artifactId: string,
  cardIndex: number,
  reviewId: string,
  now: Date = new Date(),
): UndoFlashcardReviewResponse {
  const newest = db
    .prepare(
      `SELECT id, reviewed_at, prior_json FROM flashcard_reviews
       WHERE artifact_id = ? AND card_index = ?
       ORDER BY reviewed_at DESC, rowid DESC LIMIT 1`,
    )
    .get(artifactId, cardIndex)
  if (!newest || str(newest, 'id') !== reviewId) {
    throw new ReviewUndoConflictError(
      `Review ${reviewId} is not the newest rating of card ${cardIndex}`,
    )
  }
  // A rating writes its schedule with updated_at = reviewed_at; a later change (a rework) moves it.
  const current = db
    .prepare('SELECT updated_at FROM flashcard_schedule WHERE artifact_id = ? AND card_index = ?')
    .get(artifactId, cardIndex)
  if (!current || str(current, 'updated_at') !== str(newest, 'reviewed_at')) {
    throw new ReviewUndoConflictError(
      `Card ${cardIndex} changed after review ${reviewId}, so that rating can't be undone`,
    )
  }
  const priorJson = strOrNull(newest, 'prior_json')
  const prior = priorJson ? scheduleSnapshotSchema.parse(JSON.parse(priorJson)) : null

  inTransaction(db, () => {
    db.prepare('DELETE FROM flashcard_reviews WHERE id = ?').run(reviewId)
    if (prior) writeSchedule(db, artifactId, cardIndex, prior)
    else {
      db.prepare('DELETE FROM flashcard_schedule WHERE artifact_id = ? AND card_index = ?').run(
        artifactId,
        cardIndex,
      )
    }
  })

  const card = loadCardRow(db, artifactId, cardIndex) ?? createEmptyCard(now)
  return {
    schedule: toScheduleDto(artifactId, cardIndex, card, now.getTime()),
    previews: previewCardRatings(card, now),
  }
}

/** Starts a reworked card's lapse count again; returns the count it had. */
export function restartCardLapses(
  db: DatabaseSync,
  artifactId: string,
  cardIndex: number,
  now: Date,
): number {
  const row = db
    .prepare('SELECT lapses FROM flashcard_schedule WHERE artifact_id = ? AND card_index = ?')
    .get(artifactId, cardIndex)
  if (!row) return 0
  db.prepare(
    'UPDATE flashcard_schedule SET lapses = 0, updated_at = ? WHERE artifact_id = ? AND card_index = ?',
  ).run(now.toISOString(), artifactId, cardIndex)
  return num(row, 'lapses')
}

export type CardReview = { rating: FsrsRating; reviewedAt: string }

function parseRating(value: string): FsrsRating {
  const rating = FSRS_RATINGS.find((r) => r === value)
  if (!rating) throw new Error(`Invalid flashcard rating: ${value}`)
  return rating
}

// Oldest first, per card index.
export function getDeckReviewLog(db: DatabaseSync, artifactId: string): Map<number, CardReview[]> {
  const out = new Map<number, CardReview[]>()
  for (const row of db
    .prepare(
      `SELECT card_index, rating, reviewed_at FROM flashcard_reviews
       WHERE artifact_id = ? ORDER BY reviewed_at, rowid`,
    )
    .all(artifactId)) {
    const index = num(row, 'card_index')
    const entry = { rating: parseRating(str(row, 'rating')), reviewedAt: str(row, 'reviewed_at') }
    const list = out.get(index)
    if (list) list.push(entry)
    else out.set(index, [entry])
  }
  return out
}

export type DeckDueSummary = {
  dueCount: number
  nextDueAt: string | null
}

export function getDeckDueSummary(
  db: DatabaseSync,
  artifactId: string,
  cardCount: number,
  now: Date = new Date(),
): DeckDueSummary {
  const nowMs = now.getTime()
  const rows = db
    .prepare('SELECT * FROM flashcard_schedule WHERE artifact_id = ?')
    .all(artifactId)
    .map(rowToSchedule)
  const byIndex = new Map<number, Card>()
  for (const r of rows) {
    if (r.cardIndex >= 0 && r.cardIndex < cardCount) byIndex.set(r.cardIndex, r.card)
  }

  let dueCount = 0
  let earliestFutureMs: number | null = null
  for (let i = 0; i < cardCount; i++) {
    const card = byIndex.get(i)
    if (!card || isCardDue(card, nowMs)) {
      dueCount += 1
    } else {
      const dueMs = card.due.getTime()
      if (earliestFutureMs === null || dueMs < earliestFutureMs) {
        earliestFutureMs = dueMs
      }
    }
  }
  return {
    dueCount,
    nextDueAt: earliestFutureMs !== null ? new Date(earliestFutureMs).toISOString() : null,
  }
}

export function getNotebookDeckDueSummaries(
  db: DatabaseSync,
  notebookId: string,
  now: Date = new Date(),
): Map<string, DeckDueSummary> {
  const decks = db
    .prepare(
      `SELECT id, payload_json FROM artifacts
       WHERE notebook_id = ? AND kind = 'flashcards'`,
    )
    .all(notebookId)
  if (decks.length === 0) return new Map()

  const scheduleRows = db
    .prepare(
      `SELECT s.* FROM flashcard_schedule s
       JOIN artifacts a ON a.id = s.artifact_id
       WHERE a.notebook_id = ? AND a.kind = 'flashcards'`,
    )
    .all(notebookId)
    .map(rowToSchedule)

  const byDeck = new Map<string, Map<number, Card>>()
  for (const row of scheduleRows) {
    let map = byDeck.get(row.artifactId)
    if (!map) {
      map = new Map()
      byDeck.set(row.artifactId, map)
    }
    map.set(row.cardIndex, row.card)
  }

  const nowMs = now.getTime()
  const out = new Map<string, DeckDueSummary>()
  for (const deck of decks) {
    const id = str(deck, 'id')
    const payload = flashcardsPayloadSchema.parse(JSON.parse(str(deck, 'payload_json')))
    const cardCount = payload.cards.length
    const scheduled = byDeck.get(id)
    let dueCount = 0
    let earliestFutureMs: number | null = null
    for (let i = 0; i < cardCount; i++) {
      const card = scheduled?.get(i)
      if (!card || isCardDue(card, nowMs)) {
        dueCount += 1
      } else {
        const dueMs = card.due.getTime()
        if (earliestFutureMs === null || dueMs < earliestFutureMs) {
          earliestFutureMs = dueMs
        }
      }
    }
    out.set(id, {
      dueCount,
      nextDueAt: earliestFutureMs !== null ? new Date(earliestFutureMs).toISOString() : null,
    })
  }
  return out
}

function stateBucket(state: FsrsCardState): number {
  if (state === 'learning' || state === 'relearning') return 0
  if (state === 'review') return 1
  return 2
}

// Orders due learning/relearning first, then due reviews (oldest due), then new cards (newest deck).
export function getNotebookDueQueue(
  db: DatabaseSync,
  notebookId: string,
  now: Date = new Date(),
  options: { artifactId?: string } = {},
): DueQueueDto {
  const deckRows = options.artifactId
    ? db
        .prepare(
          `SELECT id, title, payload_json, created_at FROM artifacts
           WHERE notebook_id = ? AND id = ? AND kind = 'flashcards'`,
        )
        .all(notebookId, options.artifactId)
    : db
        .prepare(
          `SELECT id, title, payload_json, created_at FROM artifacts
           WHERE notebook_id = ? AND kind = 'flashcards'
           ORDER BY created_at DESC, rowid DESC`,
        )
        .all(notebookId)

  if (deckRows.length === 0) {
    return {
      dueCount: 0,
      newCount: 0,
      learningCount: 0,
      reviewCount: 0,
      totalCards: 0,
      nextDueAt: null,
      items: [],
    }
  }

  const scheduleRows = options.artifactId
    ? db
        .prepare('SELECT * FROM flashcard_schedule WHERE artifact_id = ?')
        .all(options.artifactId)
        .map(rowToSchedule)
    : db
        .prepare(
          `SELECT s.* FROM flashcard_schedule s
           JOIN artifacts a ON a.id = s.artifact_id
           WHERE a.notebook_id = ? AND a.kind = 'flashcards'`,
        )
        .all(notebookId)
        .map(rowToSchedule)

  const byDeck = new Map<string, Map<number, Card>>()
  for (const row of scheduleRows) {
    let map = byDeck.get(row.artifactId)
    if (!map) {
      map = new Map()
      byDeck.set(row.artifactId, map)
    }
    map.set(row.cardIndex, row.card)
  }

  const nowMs = now.getTime()
  const ranked: { deckRank: number; item: DueFlashcardDto; dueMs: number }[] = []
  let totalCards = 0
  let newCount = 0
  let learningCount = 0
  let reviewCount = 0
  let earliestFutureMs: number | null = null

  deckRows.forEach((deckRow, deckRank) => {
    const artifactId = str(deckRow, 'id')
    const deckTitle = str(deckRow, 'title')
    const payload = flashcardsPayloadSchema.parse(JSON.parse(str(deckRow, 'payload_json')))
    const scheduled = byDeck.get(artifactId)

    payload.cards.forEach((flashcard, cardIndex) => {
      totalCards += 1
      const stored = scheduled?.get(cardIndex)
      const card = stored ?? createEmptyCard(now)
      if (!isCardDue(card, nowMs)) {
        const dueMs = card.due.getTime()
        if (earliestFutureMs === null || dueMs < earliestFutureMs) {
          earliestFutureMs = dueMs
        }
        return
      }

      const schedule = toScheduleDto(artifactId, cardIndex, card, nowMs)
      if (schedule.state === 'new') newCount += 1
      else if (schedule.state === 'learning' || schedule.state === 'relearning') learningCount += 1
      else reviewCount += 1

      ranked.push({
        deckRank,
        dueMs: card.due.getTime(),
        item: {
          artifactId,
          deckTitle,
          cardIndex,
          card: flashcard,
          schedule,
          previews: previewCardRatings(card, now),
        },
      })
    })
  })

  ranked.sort((a, b) => {
    const bucketDiff = stateBucket(a.item.schedule.state) - stateBucket(b.item.schedule.state)
    if (bucketDiff !== 0) return bucketDiff
    if (a.item.schedule.state !== 'new') {
      const dueDiff = a.dueMs - b.dueMs
      if (dueDiff !== 0) return dueDiff
    }
    if (a.deckRank !== b.deckRank) return a.deckRank - b.deckRank
    return a.item.cardIndex - b.item.cardIndex
  })

  return {
    dueCount: ranked.length,
    newCount,
    learningCount,
    reviewCount,
    totalCards,
    nextDueAt: earliestFutureMs !== null ? new Date(earliestFutureMs).toISOString() : null,
    items: ranked.map((r) => r.item),
  }
}

export function normalizeFront(text: string): string {
  return text.trim().toLowerCase().replace(/\s+/g, ' ')
}

function tokenizeFront(text: string): Set<string> {
  const matches = normalizeFront(text).match(/[a-z0-9_]+/g)
  return new Set(matches ?? [])
}

function tokenSimilarity(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 || b.size === 0) return 0
  let shared = 0
  for (const token of a) {
    if (b.has(token)) shared += 1
  }
  return (2 * shared) / (a.size + b.size)
}

const FUZZY_FRONT_THRESHOLD = 0.6

// Maps regenerated card indices back to prior ones (exact front first, then Dice >= 0.6) so schedules survive.
export function matchRegeneratedCards(
  oldCards: readonly Pick<Flashcard, 'front'>[],
  newCards: readonly Pick<Flashcard, 'front'>[],
  scheduledOldIndices?: ReadonlySet<number>,
): Map<number, number> {
  const mapping = new Map<number, number>()
  const claimedOld = new Set<number>()
  const eligible = (oldIndex: number): boolean =>
    !claimedOld.has(oldIndex) && (!scheduledOldIndices || scheduledOldIndices.has(oldIndex))

  const oldByNorm = new Map<string, number[]>()
  oldCards.forEach((card, i) => {
    const key = normalizeFront(card.front)
    const list = oldByNorm.get(key)
    if (list) list.push(i)
    else oldByNorm.set(key, [i])
  })

  newCards.forEach((card, newIdx) => {
    const candidates = oldByNorm.get(normalizeFront(card.front))
    if (!candidates) return
    const match = candidates.find((oldIdx) => eligible(oldIdx))
    if (match !== undefined) {
      mapping.set(newIdx, match)
      claimedOld.add(match)
    }
  })

  const unmatchedNew: { index: number; tokens: Set<string> }[] = []
  newCards.forEach((card, i) => {
    if (!mapping.has(i)) unmatchedNew.push({ index: i, tokens: tokenizeFront(card.front) })
  })
  const unmatchedOld: { index: number; tokens: Set<string> }[] = []
  oldCards.forEach((card, i) => {
    if (eligible(i)) unmatchedOld.push({ index: i, tokens: tokenizeFront(card.front) })
  })

  if (unmatchedNew.length > 0 && unmatchedOld.length > 0) {
    const pairs: { newIdx: number; oldIdx: number; score: number }[] = []
    for (const n of unmatchedNew) {
      for (const o of unmatchedOld) {
        const score = tokenSimilarity(n.tokens, o.tokens)
        if (score >= FUZZY_FRONT_THRESHOLD) {
          pairs.push({ newIdx: n.index, oldIdx: o.index, score })
        }
      }
    }
    pairs.sort((a, b) => b.score - a.score || a.newIdx - b.newIdx || a.oldIdx - b.oldIdx)
    for (const pair of pairs) {
      if (mapping.has(pair.newIdx) || claimedOld.has(pair.oldIdx)) continue
      mapping.set(pair.newIdx, pair.oldIdx)
      claimedOld.add(pair.oldIdx)
    }
  }

  return mapping
}

// Must run inside the caller's transaction.
export function remapDeckSchedule(
  db: DatabaseSync,
  artifactId: string,
  oldCards: readonly Pick<Flashcard, 'front'>[],
  newCards: readonly Pick<Flashcard, 'front'>[],
): void {
  const existingRows = db
    .prepare('SELECT * FROM flashcard_schedule WHERE artifact_id = ?')
    .all(artifactId)
  if (existingRows.length === 0) return

  const byOldIndex = new Map<number, Record<string, unknown>>()
  for (const row of existingRows) {
    byOldIndex.set(num(row, 'card_index'), row)
  }

  const mapping = matchRegeneratedCards(oldCards, newCards, new Set(byOldIndex.keys()))
  db.prepare('DELETE FROM flashcard_schedule WHERE artifact_id = ?').run(artifactId)

  const insert = db.prepare(
    `INSERT INTO flashcard_schedule
       (artifact_id, card_index, state, due_at, stability, difficulty, scheduled_days,
        learning_steps, reps, lapses, last_review_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  )
  for (const [newIdx, oldIdx] of mapping) {
    const row = byOldIndex.get(oldIdx)
    if (!row) continue
    insert.run(
      artifactId,
      newIdx,
      num(row, 'state'),
      str(row, 'due_at'),
      num(row, 'stability'),
      num(row, 'difficulty'),
      num(row, 'scheduled_days'),
      num(row, 'learning_steps'),
      num(row, 'reps'),
      num(row, 'lapses'),
      strOrNull(row, 'last_review_at'),
      str(row, 'updated_at'),
    )
  }

  const newIndexOf = new Map<number, number>()
  for (const [newIdx, oldIdx] of mapping) newIndexOf.set(oldIdx, newIdx)
  const moveReview = db.prepare('UPDATE flashcard_reviews SET card_index = ? WHERE id = ?')
  const dropReview = db.prepare('DELETE FROM flashcard_reviews WHERE id = ?')
  for (const review of db
    .prepare('SELECT id, card_index FROM flashcard_reviews WHERE artifact_id = ?')
    .all(artifactId)) {
    const newIdx = newIndexOf.get(num(review, 'card_index'))
    if (newIdx === undefined) dropReview.run(str(review, 'id'))
    else moveReview.run(newIdx, str(review, 'id'))
  }
}
