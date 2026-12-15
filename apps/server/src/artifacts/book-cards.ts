import type { DatabaseSync } from 'node:sqlite'
import type { Flashcard } from '@corvus/shared/artifacts'
import { parseRef } from '../sources/refs.ts'
import type { Source } from '../sources/types.ts'
import { checkCitations } from './citations.ts'
import { normalizeFront } from './fsrs.ts'
import { nextProvenance } from './rework.ts'
import { type ArtifactOrigin, studyLogErrors } from './save.ts'
import { MAX_CARDS } from './schemas.ts'
import { getArtifact, saveArtifact, updateArtifact } from './store.ts'

const MAX_TITLE = 120

export type BookCardsInput = { bookId: string; bookTitle: string; cards: Flashcard[] }

export type BookCardsResult =
  | {
      ok: true
      deck: { id: string; title: string; cardCount: number }
      /** True when these cards started a new deck (the first, or the old one was full). */
      started: boolean
      added: number
      /** Fronts left out because one of this book's decks already asks them. */
      skipped: string[]
    }
  | { ok: false; errors: string[] }

export function bookDeckTitle(bookTitle: string, number: number): string {
  const suffix = number > 1 ? `: my cards ${number}` : ': my cards'
  const room = MAX_TITLE - suffix.length
  const title = bookTitle.length <= room ? bookTitle : `${bookTitle.slice(0, room - 1)}…`
  return `${title}${suffix}`
}

function bookDecks(db: DatabaseSync, notebookId: string, bookId: string) {
  return db
    .prepare(
      `SELECT deck_id, number FROM book_card_decks
       WHERE notebook_id = ? AND book_id = ? ORDER BY number`,
    )
    .all(notebookId, bookId)
    .flatMap((row) => {
      const deck = getArtifact(db, String(row.deck_id))
      return deck?.kind === 'flashcards' ? [{ deck, number: Number(row.number) }] : []
    })
}

function citesBook(card: Flashcard, bookId: string): boolean {
  return card.citations.some((ref) => {
    try {
      return parseRef(ref.trim()).sourceId === bookId
    } catch {
      return false
    }
  })
}

const withRefs = (card: Flashcard, map: ReadonlyMap<string, string>): Flashcard => ({
  ...card,
  citations: card.citations.map((r) => map.get(r) ?? r),
})

/**
 * Appends cards to the learner's own deck for a book, made while reading. The newest deck takes
 * them; a batch that would overfill it starts the next one.
 */
export async function addBookCards(
  db: DatabaseSync,
  loadSource: (id: string) => Promise<Source>,
  input: BookCardsInput,
  origin: ArtifactOrigin,
  now: Date = new Date(),
): Promise<BookCardsResult> {
  const errors: string[] = []
  input.cards.forEach((card, i) => {
    if (!citesBook(card, input.bookId)) {
      errors.push(`card ${i + 1}: cite the passage it comes from in ${input.bookId}`)
    }
  })
  const check = await checkCitations(
    input.cards.flatMap((c) => c.citations),
    loadSource,
  )
  errors.push(
    ...check.errors,
    ...studyLogErrors(db, origin.notebookId, [
      ...new Set(input.cards.flatMap((c) => c.studyLogIds ?? [])),
    ]),
  )
  if (errors.length > 0) return { ok: false, errors }

  const decks = bookDecks(db, origin.notebookId, input.bookId)
  const asked = new Set(
    decks.flatMap(({ deck }) => deck.payload.cards.map((c) => normalizeFront(c.front))),
  )
  const fresh: Flashcard[] = []
  const skipped: string[] = []
  for (const card of input.cards) {
    const front = normalizeFront(card.front)
    if (asked.has(front)) {
      skipped.push(card.front)
      continue
    }
    asked.add(front)
    fresh.push(withRefs(card, check.normalized))
  }

  const current = decks.at(-1)
  if (fresh.length === 0) {
    const deck = current?.deck
    return deck
      ? {
          ok: true,
          deck: { id: deck.id, title: deck.title, cardCount: deck.payload.cards.length },
          started: false,
          added: 0,
          skipped,
        }
      : { ok: false, errors: ['cards: no cards to add'] }
  }

  if (current && current.deck.payload.cards.length + fresh.length <= MAX_CARDS) {
    const { deck } = current
    const cards = [...deck.payload.cards, ...fresh]
    updateArtifact(db, deck.id, {
      kind: 'flashcards',
      payload: { cards },
      title: deck.title,
      scope: deck.scope,
      model: origin.model,
      threadId: origin.threadId,
      provenance: nextProvenance(deck.provenance, check.provenance, cards),
    })
    return {
      ok: true,
      deck: { id: deck.id, title: deck.title, cardCount: cards.length },
      started: false,
      added: fresh.length,
      skipped,
    }
  }

  const number = (current?.number ?? 0) + 1
  const title = bookDeckTitle(input.bookTitle, number)
  const id = saveArtifact(db, {
    kind: 'flashcards',
    payload: { cards: fresh },
    title,
    scope: { query: `Cards made while reading ${input.bookTitle}` },
    model: origin.model,
    notebookId: origin.notebookId,
    threadId: origin.threadId,
    provenance: nextProvenance([], check.provenance, fresh),
  })
  db.prepare(
    `INSERT INTO book_card_decks (deck_id, notebook_id, book_id, number, created_at)
     VALUES (?, ?, ?, ?, ?)`,
  ).run(id, origin.notebookId, input.bookId, number, now.toISOString())
  return {
    ok: true,
    deck: { id, title, cardCount: fresh.length },
    started: true,
    added: fresh.length,
    skipped,
  }
}
