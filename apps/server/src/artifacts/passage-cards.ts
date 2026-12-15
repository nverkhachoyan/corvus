import type { DatabaseSync } from 'node:sqlite'
import type { PassageCardDto } from '@corvus/shared/artifacts'
import type { BookBlock } from '../books/meta.ts'
import { fileBlocks } from '../books/split.ts'
import { parseRef } from '../sources/refs.ts'
import type { Ref } from '../sources/types.ts'
import { getDeckSchedules } from './fsrs.ts'
import { getArtifact, listArtifacts } from './store.ts'

type BookFiles = {
  blocks: ReadonlyMap<string, BookBlock>
  read: (file: string) => Promise<string>
}

function parsed(ref: string): Ref | null {
  try {
    return parseRef(ref.trim())
  } catch {
    return null
  }
}

/** The paragraph a line range starts in, as an aside pinned at that line would hang from. */
async function blockAtLine(book: BookFiles, file: string, line: number): Promise<string | null> {
  let text: string
  try {
    text = await book.read(file)
  } catch {
    return null
  }
  let found: string | null = null
  for (const { id, block } of fileBlocks(text)) {
    if (found === null || block.start + 1 <= line) found = id
    if (block.end >= line) break
  }
  return found !== null && book.blocks.get(found)?.file === file ? found : null
}

/**
 * Every card in the notebook's decks that cites a passage of the book, once under each
 * paragraph it cites. Cites of blocks a re-added book lost are left out.
 */
export async function bookPassageCards(
  db: DatabaseSync,
  notebookId: string,
  bookId: string,
  book: BookFiles,
  now: Date = new Date(),
): Promise<PassageCardDto[]> {
  const texts = new Map<string, Promise<string>>()
  const files: BookFiles = {
    blocks: book.blocks,
    read: (file) => {
      let text = texts.get(file)
      if (!text) {
        text = book.read(file)
        texts.set(file, text)
      }
      return text
    },
  }
  const out: PassageCardDto[] = []
  const decks = listArtifacts(db, notebookId)
    .filter((a) => a.kind === 'flashcards')
    .reverse()
  for (const summary of decks) {
    const deck = getArtifact(db, summary.id)
    if (deck?.kind !== 'flashcards') continue
    let schedules: ReturnType<typeof getDeckSchedules> | null = null
    for (const [cardIndex, card] of deck.payload.cards.entries()) {
      const placed = new Set<string>()
      for (const raw of card.citations) {
        const ref = parsed(raw)
        if (ref?.sourceId !== bookId) continue
        const block = ref.block
          ? book.blocks.has(ref.block)
            ? ref.block
            : null
          : await blockAtLine(files, ref.path, ref.range?.start ?? 1)
        if (block) placed.add(block)
      }
      if (placed.size === 0) continue
      schedules ??= getDeckSchedules(db, deck.id, now)
      const schedule = schedules.get(cardIndex)
      for (const block of placed) {
        out.push({
          file: book.blocks.get(block)?.file ?? '',
          block,
          deckId: deck.id,
          deckTitle: deck.title,
          cardIndex,
          front: card.front,
          back: card.back,
          state: schedule?.state ?? 'new',
          dueAt: schedule?.dueAt ?? null,
          isDue: schedule?.isDue ?? false,
          lapses: schedule?.lapses ?? 0,
        })
      }
    }
  }
  return out
}
