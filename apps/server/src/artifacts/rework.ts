import type { DatabaseSync } from 'node:sqlite'
import type { Flashcard, ProvenanceDto } from '@corvus/shared/artifacts'
import { parseRef } from '../sources/refs.ts'
import type { Source } from '../sources/types.ts'
import { checkCitations } from './citations.ts'
import { type ArtifactOrigin, studyLogErrors } from './save.ts'
import { MAX_CARDS } from './schemas.ts'
import { getArtifact, reworkDeckCard } from './store.ts'

export type ReworkInput = {
  deckId: string
  /** 0-based. */
  cardIndex: number
  card: Flashcard
  added: Flashcard[]
}

export type ReworkResult =
  | {
      ok: true
      title: string
      cardCount: number
      addedFrom: number
      lapsesBefore: number
    }
  | { ok: false; errors: string[] }

function withRefs(card: Flashcard, map: ReadonlyMap<string, string>): Flashcard {
  return { ...card, citations: card.citations.map((r) => map.get(r) ?? r) }
}

const fileKey = (sourceId: string, path: string) => `${sourceId}\u0000${path}`

function citedFiles(cards: readonly Flashcard[]): Set<string> {
  const files = new Set<string>()
  for (const ref of cards.flatMap((c) => c.citations)) {
    try {
      const { sourceId, path } = parseRef(ref)
      files.add(fileKey(sourceId, path))
    } catch {}
  }
  return files
}

// Untouched cards keep the file versions they were saved from; files no card cites any more go.
export function nextProvenance(
  kept: readonly ProvenanceDto[],
  fresh: readonly ProvenanceDto[],
  cards: readonly Flashcard[],
): ProvenanceDto[] {
  const cited = citedFiles(cards)
  const byFile = new Map<string, ProvenanceDto>()
  for (const p of [...kept, ...fresh]) {
    const key = fileKey(p.sourceId, p.path)
    if (cited.has(key)) byFile.set(key, p)
  }
  return [...byFile.values()]
}

export async function reworkFlashcard(
  db: DatabaseSync,
  loadSource: (id: string) => Promise<Source>,
  input: ReworkInput,
  origin: ArtifactOrigin,
  now: Date = new Date(),
): Promise<ReworkResult> {
  const deck = getArtifact(db, input.deckId)
  if (!deck || deck.notebookId !== origin.notebookId) {
    return { ok: false, errors: [`deck: ${input.deckId} is not a flashcard deck in this notebook`] }
  }
  if (deck.kind !== 'flashcards') {
    return { ok: false, errors: [`deck: ${input.deckId} is a quiz, not a flashcard deck`] }
  }
  const cards = deck.payload.cards
  const errors: string[] = []
  if (input.cardIndex < 0 || input.cardIndex >= cards.length) {
    errors.push(`card: the deck has cards 1 to ${cards.length}, not ${input.cardIndex + 1}`)
  }
  const total = cards.length + input.added.length
  if (total > MAX_CARDS) {
    errors.push(`add: the deck would have ${total} cards; a deck holds at most ${MAX_CARDS}`)
  }
  const written = [input.card, ...input.added]
  const check = await checkCitations(
    written.flatMap((c) => c.citations),
    loadSource,
  )
  errors.push(
    ...check.errors,
    ...studyLogErrors(db, origin.notebookId, [
      ...new Set(written.flatMap((c) => c.studyLogIds ?? [])),
    ]),
  )
  if (errors.length > 0) return { ok: false, errors }

  const next = [...cards, ...input.added.map((c) => withRefs(c, check.normalized))]
  next[input.cardIndex] = withRefs(input.card, check.normalized)
  const { lapsesBefore } = reworkDeckCard(
    db,
    deck.id,
    {
      cards: next,
      cardIndex: input.cardIndex,
      addsCards: input.added.length > 0,
      provenance: nextProvenance(deck.provenance, check.provenance, next),
      model: origin.model,
      threadId: origin.threadId,
    },
    now,
  )
  return {
    ok: true,
    title: deck.title,
    cardCount: next.length,
    addedFrom: cards.length,
    lapsesBefore,
  }
}
