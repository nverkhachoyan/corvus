import { join } from 'node:path'
import { tempDir } from '@corvus/testing/server'
import { describe, expect, it } from 'vitest'
import { corvusTools, createToolContext } from '../agent/tools.ts'
import { createThread, deleteThread } from '../chat/threads.ts'
import { createApp } from '../http/app.ts'
import { createNotebook } from '../notebooks/notebooks.ts'
import { addSource, deleteSource } from '../registry.ts'
import { writeBook } from '../sources/books.ts'
import { openMemoryDb } from '../store/db.ts'
import { buildBook } from './build.ts'
import { bookWarmups, recordWarmup } from './warmups.ts'

const CHAPTER = ['# Chapter 6: Files', '', 'Intro.', '', '## Disks', '', 'Two surfaces.', ''].join(
  '\n',
)
const DISKS = 'ch06/01-disks.md'

async function setup() {
  const db = openMemoryDb()
  const dir = await tempDir('corvus-warmups-')
  const booksDir = join(dir, 'books')
  const built = buildBook({
    chapter: '06',
    transcription: {
      chapterFile: '06-files.md',
      text: CHAPTER,
      bytes: Buffer.from(CHAPTER),
      figures: [],
    },
    title: 'Book',
    author: 'Author',
    origin: { kind: 'transcription', folder: null },
  })
  const root = await writeBook(booksDir, 'bk', built.files)
  await addSource(db, { id: 'bk', notebookId: 'default', kind: 'book', rootPath: root })
  return { db, booksDir }
}

function warmupTool() {
  const found = corvusTools.find((t) => t.name === 'record_warmup')
  if (!found) throw new Error('Missing tool: record_warmup')
  return found
}

const base = {
  notebookId: 'default',
  bookId: 'bk',
  chapter: 'ch06',
  file: DISKS,
  threadId: null,
}

describe('section warm-ups store', () => {
  it('keeps the newest warm-up of each section, with blank questions dropped', async () => {
    const { db } = await setup()
    recordWarmup(db, { ...base, questions: ['Old one?', 'Old two?'] }, () => new Date(1000))
    recordWarmup(
      db,
      { ...base, questions: [' Why two surfaces? ', '', 'What spins?'] },
      () => new Date(2000),
    )
    expect(bookWarmups(db, 'bk')).toEqual([
      {
        chapter: 'ch06',
        file: DISKS,
        questions: ['Why two surfaces?', 'What spins?'],
        createdAt: new Date(2000).toISOString(),
      },
    ])
    expect(recordWarmup(db, { ...base, questions: ['Only one?', ' '] }).questions).toEqual([
      'Only one?',
    ])
    expect(() => recordWarmup(db, { ...base, questions: [' ', ''] })).toThrow(
      'at least one question',
    )
  })

  it('goes away with the book and outlives the chat it came from', async () => {
    const { db, booksDir } = await setup()
    const thread = createThread(db, { notebookId: 'default' })
    await warmupTool().run(createToolContext(db, 'default', { threadId: thread.id, model: null }), {
      section: `bk:${DISKS}`,
      questions: ['Why?', 'How?'],
    })
    deleteThread(db, thread.id)
    expect(bookWarmups(db, 'bk')).toHaveLength(1)
    await deleteSource(db, 'bk', { uploadsDir: '', booksDir })
    expect(db.prepare('SELECT count(*) AS n FROM section_warmups').get()).toEqual({ n: 0 })
  })
})

describe('record_warmup', () => {
  it('saves questions for a section from a ref inside it', async () => {
    const { db } = await setup()
    const result = await warmupTool().run(createToolContext(db, 'default'), {
      section: `bk:${DISKS}#L3-4`,
      questions: ['Why does a platter have two surfaces?', 'What would one surface cost?'],
    })
    expect(result).toBe(
      'Saved 2 warm-up questions for "Disks" (bk:ch06/01-disks.md). The Reader shows them above the section.',
    )
    expect(bookWarmups(db, 'bk')).toMatchObject([{ chapter: 'ch06', file: DISKS }])
  })

  it('refuses anything that is not a section of a book in this notebook', async () => {
    const { db } = await setup()
    const other = createNotebook(db, { name: 'Other' })
    const run = (section: string, notebookId = 'default') =>
      warmupTool().run(createToolContext(db, notebookId), { section, questions: ['A?', 'B?'] })
    await expect(run('nope')).rejects.toThrow('"nope" is not a ref')
    await expect(run(`bk:${DISKS}`, other.id)).rejects.toThrow('there is no book "bk"')
    await expect(run('bk:book.yaml')).rejects.toThrow('is not a section of "Book"')
    expect(bookWarmups(db, 'bk')).toEqual([])
  })

  it('serves a book warm-ups to its own notebook only', async () => {
    const { db } = await setup()
    recordWarmup(db, { ...base, questions: ['A?', 'B?'] })
    const other = createNotebook(db, { name: 'Other' })
    const app = createApp({ db, providers: [], watchers: new Map(), startWatcher: async () => {} })
    const url = 'http://127.0.0.1:4321/api/notebooks'
    const res = await app.request(`${url}/default/books/bk/warmups`)
    expect(res.status).toBe(200)
    expect(await res.json()).toMatchObject([{ file: DISKS, questions: ['A?', 'B?'] }])
    expect((await app.request(`${url}/${other.id}/books/bk/warmups`)).status).toBe(404)
  })
})
