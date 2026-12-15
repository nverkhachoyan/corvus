import { join } from 'node:path'
import type { Flashcard } from '@corvus/shared/artifacts'
import { tempDir } from '@corvus/testing/server'
import { describe, expect, it } from 'vitest'
import { buildBook } from '../books/build.ts'
import { bookBlocks } from '../books/meta.ts'
import { fileBlocks } from '../books/split.ts'
import { createNotebook } from '../notebooks/notebooks.ts'
import { addSource, loadSource } from '../registry.ts'
import { writeBook } from '../sources/books.ts'
import { openMemoryDb } from '../store/db.ts'
import { reviewFlashcard } from './fsrs.ts'
import { bookPassageCards } from './passage-cards.ts'
import { saveArtifact } from './store.ts'

const CHAPTER = [
  '# Chapter 6: Files',
  '',
  'Intro.',
  '',
  '## Disks',
  '',
  'Two surfaces.',
  '',
  'Each with a head.',
  '',
].join('\n')
const DISKS = 'ch06/01-disks.md'

async function setup() {
  const db = openMemoryDb()
  const dir = await tempDir('corvus-passage-cards-')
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
  const root = await writeBook(join(dir, 'books'), 'bk', built.files)
  await addSource(db, { id: 'bk', notebookId: 'default', kind: 'book', rootPath: root })
  const source = await loadSource(db, 'bk')
  const text = await source.read(DISKS)
  const lines = text.split('\n')
  const block = (para: string) => {
    const found = fileBlocks(text).find((b) => b.block.text.trim() === para)
    if (!found) throw new Error(`no block ${para}`)
    return { id: found.id, line: lines.indexOf(para) + 1 }
  }
  const book = { blocks: await bookBlocks(source), read: (f: string) => source.read(f) }
  const cards = (notebookId = 'default') => bookPassageCards(db, notebookId, 'bk', book)
  return { db, block, cards }
}

function deck(db: ReturnType<typeof openMemoryDb>, cards: Flashcard[], notebookId = 'default') {
  return saveArtifact(db, {
    kind: 'flashcards',
    title: 'Disks deck',
    scope: { query: 'disks' },
    model: 'test-model',
    notebookId,
    threadId: null,
    provenance: [],
    payload: { cards },
  })
}

describe('bookPassageCards', () => {
  it('places each card under the paragraphs it cites, by block or by line', async () => {
    const ctx = await setup()
    const two = ctx.block('Two surfaces.')
    const head = ctx.block('Each with a head.')
    const id = deck(ctx.db, [
      { front: 'By block?', back: 'Yes', citations: [`bk:${DISKS}#${two.id}`] },
      { front: 'By line?', back: 'Yes', citations: [`bk:${DISKS}#L${head.line}`] },
      {
        front: 'Both?',
        back: 'Yes',
        citations: [`bk:${DISKS}#${two.id}`, `bk:${DISKS}#L${two.line}`, `bk:${DISKS}#${head.id}`],
      },
      { front: 'Elsewhere?', back: 'No', citations: ['other:notes.md#L1'] },
      { front: 'Lost block?', back: 'No', citations: [`bk:${DISKS}#b0000000`] },
      { front: 'Bad ref?', back: 'No', citations: ['not a ref'] },
    ])
    const cards = await ctx.cards()
    expect(cards.map((c) => [c.front, c.block])).toEqual([
      ['By block?', two.id],
      ['By line?', head.id],
      ['Both?', two.id],
      ['Both?', head.id],
    ])
    expect(cards[0]).toMatchObject({
      file: DISKS,
      deckId: id,
      deckTitle: 'Disks deck',
      cardIndex: 0,
      back: 'Yes',
      state: 'new',
      dueAt: null,
      isDue: false,
      lapses: 0,
    })
  })

  it('carries the schedule of a studied card and leaves out other notebooks', async () => {
    const ctx = await setup()
    const two = ctx.block('Two surfaces.')
    const cite = [`bk:${DISKS}#${two.id}`]
    const id = deck(ctx.db, [{ front: 'Studied?', back: 'Yes', citations: cite }])
    createNotebook(ctx.db, { id: 'other', name: 'Other' })
    deck(ctx.db, [{ front: 'Not here', back: 'No', citations: cite }], 'other')
    reviewFlashcard(ctx.db, id, 0, 'good')
    const [card, ...rest] = await ctx.cards()
    expect(rest).toEqual([])
    expect(card?.state).not.toBe('new')
    expect(card?.dueAt).toEqual(expect.any(String))
    expect(card?.isDue).toBe(false)
  })
})
