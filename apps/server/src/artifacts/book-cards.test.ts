import { join } from 'node:path'
import type { Flashcard } from '@corvus/shared/artifacts'
import { tempDir } from '@corvus/testing/server'
import { describe, expect, it } from 'vitest'
import { corvusTools, createToolContext } from '../agent/tools.ts'
import { buildBook } from '../books/build.ts'
import { createNotebook } from '../notebooks/notebooks.ts'
import { addSource, deleteSource, loadSource } from '../registry.ts'
import { writeBook } from '../sources/books.ts'
import { openMemoryDb } from '../store/db.ts'
import { addBookCards, bookDeckTitle } from './book-cards.ts'
import { getDeckSchedules, reviewFlashcard } from './fsrs.ts'
import { MAX_CARDS } from './schemas.ts'
import { deleteArtifact, getArtifact } from './store.ts'

const CHAPTER = ['# Chapter 6: Files', '', 'Intro.', '', '## Disks', '', 'Two surfaces.', ''].join(
  '\n',
)
const DISKS = 'ch06/01-disks.md'
const ORIGIN = { notebookId: 'default', threadId: null, model: 'test-model' }

async function setup() {
  const db = openMemoryDb()
  const dir = await tempDir('corvus-book-cards-')
  const booksDir = join(dir, 'books')
  const built = buildBook({
    chapter: '06',
    transcription: {
      chapterFile: '06-files.md',
      text: CHAPTER,
      bytes: Buffer.from(CHAPTER),
      figures: [],
    },
    title: 'Operating Systems',
    author: 'Author',
    origin: { kind: 'transcription', folder: null },
  })
  const root = await writeBook(booksDir, 'bk', built.files)
  await addSource(db, { id: 'bk', notebookId: 'default', kind: 'book', rootPath: root })
  const load = (id: string) => loadSource(db, id)
  return { db, load, booksDir }
}

const card = (front: string): Flashcard => ({
  front,
  back: `Answer to ${front}`,
  citations: [`bk:${DISKS}#L1`],
})

function deckOf(db: ReturnType<typeof openMemoryDb>, id: string) {
  const deck = getArtifact(db, id)
  if (deck?.kind !== 'flashcards') throw new Error('not a deck')
  return deck
}

const add = (ctx: Awaited<ReturnType<typeof setup>>, cards: Flashcard[], notebookId = 'default') =>
  addBookCards(
    ctx.db,
    ctx.load,
    { bookId: 'bk', bookTitle: 'Operating Systems', cards },
    { ...ORIGIN, notebookId },
  )

describe('bookDeckTitle', () => {
  it('numbers decks after the first and keeps long titles under the limit', () => {
    expect(bookDeckTitle('OSTEP', 1)).toBe('OSTEP: my cards')
    expect(bookDeckTitle('OSTEP', 2)).toBe('OSTEP: my cards 2')
    const long = bookDeckTitle('x'.repeat(200), 3)
    expect(long).toHaveLength(120)
    expect(long.endsWith('…: my cards 3')).toBe(true)
  })
})

describe('addBookCards', () => {
  it('starts the book deck once, then appends to it and skips fronts it already asks', async () => {
    const ctx = await setup()
    const first = await add(ctx, [card('Why two surfaces?')])
    if (!first.ok) throw new Error(first.errors.join('\n'))
    expect(first).toMatchObject({
      started: true,
      added: 1,
      skipped: [],
      deck: { title: 'Operating Systems: my cards', cardCount: 1 },
    })
    const deck = deckOf(ctx.db, first.deck.id)
    expect(deck.scope).toEqual({ query: 'Cards made while reading Operating Systems' })
    expect(deck.provenance.map((p) => [p.sourceId, p.path])).toEqual([['bk', DISKS]])

    reviewFlashcard(ctx.db, first.deck.id, 0, 'good')
    const now = new Date()
    const before = getDeckSchedules(ctx.db, first.deck.id, now).get(0)
    expect(before?.reps).toBe(1)

    const second = await add(ctx, [card('  why TWO surfaces? '), card('What spins?')])
    if (!second.ok) throw new Error(second.errors.join('\n'))
    expect(second).toMatchObject({
      started: false,
      added: 1,
      skipped: ['  why TWO surfaces? '],
      deck: { id: first.deck.id, cardCount: 2 },
    })
    expect(deckOf(ctx.db, first.deck.id).payload.cards.map((c) => c.front)).toEqual([
      'Why two surfaces?',
      'What spins?',
    ])
    const after = getDeckSchedules(ctx.db, first.deck.id, now)
    expect(after.get(0)).toEqual(before)
    expect(after.has(1)).toBe(false)

    const again = await add(ctx, [card('What spins?')])
    expect(again).toMatchObject({ ok: true, added: 0, skipped: ['What spins?'] })
  })

  it('starts the next deck when a batch would overfill the current one', async () => {
    const ctx = await setup()
    for (let i = 0; i < MAX_CARDS; i += 5) {
      const batch = await add(
        ctx,
        Array.from({ length: 5 }, (_, j) => card(`Question ${i + j}?`)),
      )
      expect(batch.ok).toBe(true)
    }
    const next = await add(ctx, [card('One more?')])
    if (!next.ok) throw new Error(next.errors.join('\n'))
    expect(next).toMatchObject({
      started: true,
      deck: { title: 'Operating Systems: my cards 2', cardCount: 1 },
    })
    const repeat = await add(ctx, [card('Question 3?')])
    expect(repeat).toMatchObject({ ok: true, added: 0, skipped: ['Question 3?'] })
  })

  it('refuses cards that do not cite the book or cite lines that are not there', async () => {
    const ctx = await setup()
    const result = await add(ctx, [
      { front: 'Uncited?', back: 'No', citations: ['other:notes.md#L1'] },
      { front: 'Far?', back: 'No', citations: [`bk:${DISKS}#L900`] },
    ])
    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.errors[0]).toBe('card 1: cite the passage it comes from in bk')
    expect(result.errors.join('\n')).toMatch(/L900/)
  })

  it('starts over after the deck is deleted and keeps notebooks apart', async () => {
    const ctx = await setup()
    createNotebook(ctx.db, { id: 'other', name: 'Other' })
    const first = await add(ctx, [card('Why two surfaces?')])
    if (!first.ok) throw new Error(first.errors.join('\n'))
    const elsewhere = await add(ctx, [card('Why two surfaces?')], 'other')
    expect(elsewhere).toMatchObject({ ok: true, started: true, added: 1 })

    deleteArtifact(ctx.db, first.deck.id)
    const fresh = await add(ctx, [card('Why two surfaces?')])
    expect(fresh).toMatchObject({
      ok: true,
      started: true,
      deck: { title: 'Operating Systems: my cards' },
    })
  })

  it('keeps the decks when the book goes', async () => {
    const ctx = await setup()
    const first = await add(ctx, [card('Why two surfaces?')])
    if (!first.ok) throw new Error(first.errors.join('\n'))
    await deleteSource(ctx.db, 'bk', { uploadsDir: '', booksDir: ctx.booksDir })
    expect(getArtifact(ctx.db, first.deck.id)?.title).toBe('Operating Systems: my cards')
    expect(ctx.db.prepare('SELECT count(*) AS n FROM book_card_decks').get()).toEqual({ n: 0 })
  })
})

describe('add_flashcards tool', () => {
  const tool = () => {
    const found = corvusTools.find((t) => t.name === 'add_flashcards')
    if (!found) throw new Error('Missing tool: add_flashcards')
    return found
  }

  it('says where the cards went and refuses books outside the notebook', async () => {
    const ctx = await setup()
    const toolCtx = createToolContext(ctx.db, 'default', { threadId: null, model: null })
    const started = await tool().run(toolCtx, { book: 'bk', cards: [card('Why two surfaces?')] })
    expect(started).toMatch(
      /^Started the deck "Operating Systems: my cards" \(id [0-9a-f-]{36}\) with 1 card\. /,
    )
    const added = await tool().run(toolCtx, {
      book: 'bk',
      cards: [card('Why two surfaces?'), card('What spins?')],
    })
    expect(added).toMatch(
      /^Added 1 card to "Operating Systems: my cards" \(id [0-9a-f-]{36}\), now 2 cards\. Skipped 1 card the deck already asks: "Why two surfaces\?"\./,
    )
    createNotebook(ctx.db, { id: 'other', name: 'Other' })
    await expect(
      tool().run(createToolContext(ctx.db, 'other', { threadId: null, model: null }), {
        book: 'bk',
        cards: [card('Why?')],
      }),
    ).rejects.toThrow('there is no book "bk" in this notebook')
  })
})
