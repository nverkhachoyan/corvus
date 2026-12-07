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
} from '@corvus/shared/artifacts'
import { type Card, createEmptyCard, fsrs, type Grade, Rating, State } from 'ts-fsrs'
import { getArtifact } from './generators/artifacts.ts'
import { flashcardsPayloadSchema } from './generators/schemas.ts'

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

/** Computes next-due previews for all four FSRS ratings at `now`. */
export function previewCardRatings(card: Card, now: Date = new Date()): FlashcardRatingPreviewsDto {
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

/** Loads one card's current FSRS schedule (or an implicit New card when never reviewed). */
export function getCardSchedule(
  db: DatabaseSync,
  artifactId: string,
  cardIndex: number,
  now: Date = new Date(),
): FlashcardScheduleDto {
  const card = loadCardRow(db, artifactId, cardIndex) ?? createEmptyCard(now)
  return toScheduleDto(artifactId, cardIndex, card, now.getTime())
}

/**
 * Applies an FSRS rating to a single flashcard and persists its updated scheduling state.
 * Throws if the artifact does not exist, is not a flashcard deck, or `cardIndex` is out of range.
 */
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

  const current = loadCardRow(db, artifactId, cardIndex) ?? createEmptyCard(now)
  const grade = RATING_TO_GRADE[rating]
  const nextCard = scheduler.next(current, now, grade).card
  const updatedAt = now.toISOString()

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
    nextCard.state,
    nextCard.due.toISOString(),
    nextCard.stability,
    nextCard.difficulty,
    nextCard.scheduled_days,
    nextCard.learning_steps,
    nextCard.reps,
    nextCard.lapses,
    nextCard.last_review ? nextCard.last_review.toISOString() : null,
    updatedAt,
  )

  return {
    schedule: toScheduleDto(artifactId, cardIndex, nextCard, now.getTime()),
    previews: previewCardRatings(nextCard, now),
  }
}

export type DeckDueSummary = {
  dueCount: number
  nextDueAt: string | null
}

/** Computes `dueCount` and earliest future `nextDueAt` for one flashcard deck. */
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

/** Computes `dueCount` and `nextDueAt` for every flashcard deck in a notebook. */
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

/**
 * Builds the daily due queue for a notebook (or a single flashcard deck when `artifactId` is given).
 * Due learning/relearning cards come first, then overdue/due review cards (oldest due first),
 * then new cards (newest deck first, card order within each deck).
 */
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

function normalizeFront(text: string): string {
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

/**
 * Maps regenerated card indices (`newIndex`) back to prior card indices (`oldIndex`) so FSRS
 * scheduling state survives deck regeneration. Matches exact normalized fronts first, then
 * high-overlap fronts (Dice similarity >= 0.6) greedily 1-to-1.
 */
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

  // Pass 1: exact normalized front match.
  newCards.forEach((card, newIdx) => {
    const candidates = oldByNorm.get(normalizeFront(card.front))
    if (!candidates) return
    const match = candidates.find((oldIdx) => eligible(oldIdx))
    if (match !== undefined) {
      mapping.set(newIdx, match)
      claimedOld.add(match)
    }
  })

  // Pass 2: fuzzy token match for remaining unmatched cards.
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

/**
 * Carries over FSRS scheduling rows for a flashcard deck that is being regenerated in place.
 * Intended to run inside the caller's transaction.
 */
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
}
