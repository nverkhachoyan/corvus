import { copyFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { pathToFileURL } from 'node:url'
import { isConfirmingTerm, isShakyTerm, termDueAt } from '@corvus/shared/books'
import { tempDir } from '@corvus/testing/server'
import { describe, expect, it } from 'vitest'
import { corvusTools, createToolContext } from '../agent/tools.ts'
import { createThread, deleteThread } from '../chat/threads.ts'
import { createApp } from '../http/app.ts'
import { createNotebook } from '../notebooks/notebooks.ts'
import { addSource, deleteSource, loadSource } from '../registry.ts'
import { writeBook } from '../sources/books.ts'
import { openMemoryDb } from '../store/db.ts'
import { migrate } from '../store/migrate.ts'
import { buildBook } from './build.ts'
import { fileBlocks } from './split.ts'
import {
  bookTerms,
  notebookDueTerms,
  recordTermResults,
  removeTerm,
  saveTerms,
  termKey,
} from './terms.ts'

const CHAPTER = [
  '# Chapter 6: Files',
  '',
  'Intro.',
  '',
  '## Disks',
  '',
  'A platter is one spinning surface.',
  '',
  'An inode holds the metadata of a file.',
  '',
].join('\n')
const DISKS = 'ch06/01-disks.md'

async function setup() {
  const db = openMemoryDb()
  const dir = await tempDir('corvus-terms-')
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
  const disks = await (await loadSource(db, 'bk')).read(DISKS)
  const blockOf = (text: string) => {
    const found = fileBlocks(disks).find((b) => b.block.text.includes(text))
    if (!found) throw new Error(`no block with ${text}`)
    return found.id
  }
  return { db, booksDir, platter: blockOf('platter'), inode: blockOf('inode') }
}

function termsTool() {
  const found = corvusTools.find((t) => t.name === 'save_key_terms')
  if (!found) throw new Error('Missing tool: save_key_terms')
  return found
}

const at = (block: string) => ({ chapter: 'ch06', file: DISKS, block })

describe('key terms store', () => {
  it('folds case, accents and spacing into one entry per term', () => {
    expect(termKey('  Café   Crème ')).toBe('cafe creme')
    expect(termKey('INODE')).toBe(termKey('inode'))
  })

  it('lists terms alphabetically and replaces a term saved again', async () => {
    const { db, platter, inode } = await setup()
    const base = { notebookId: 'default', bookId: 'bk', threadId: null }
    const first = saveTerms(
      db,
      {
        ...base,
        terms: [
          { term: 'platter', definition: 'Old.', ...at(platter) },
          { term: 'Inode', definition: 'Holds metadata.', ...at(inode) },
        ],
      },
      () => new Date(1000),
    )
    expect(first.updated).toBe(0)
    const second = saveTerms(
      db,
      {
        ...base,
        terms: [{ term: ' Platter ', definition: ' A spinning surface. ', ...at(platter) }],
      },
      () => new Date(2000),
    )
    expect(second.updated).toBe(1)
    expect(bookTerms(db, 'bk')).toMatchObject([
      { term: 'Inode', definition: 'Holds metadata.' },
      {
        id: first.saved.find((t) => t.term === 'platter')?.id,
        term: 'Platter',
        definition: 'A spinning surface.',
        block: platter,
        createdAt: new Date(1000).toISOString(),
        updatedAt: new Date(2000).toISOString(),
      },
    ])
    expect(() =>
      saveTerms(db, { ...base, terms: [{ term: ' ', definition: 'x', ...at(platter) }] }),
    ).toThrow('needs a term and a definition')
    const inodeId = bookTerms(db, 'bk')[0]?.id ?? ''
    expect(removeTerm(db, 'other', inodeId)).toBe(false)
    expect(removeTerm(db, 'bk', inodeId)).toBe(true)
    expect(bookTerms(db, 'bk').map((t) => t.term)).toEqual(['Platter'])
  })

  it('goes away with the book and outlives the chat it came from', async () => {
    const { db, booksDir, platter } = await setup()
    const thread = createThread(db, { notebookId: 'default' })
    await termsTool().run(createToolContext(db, 'default', { threadId: thread.id, model: null }), {
      book: 'bk',
      terms: [{ term: 'Platter', definition: 'A surface.', cite: `bk:${DISKS}#${platter}` }],
    })
    deleteThread(db, thread.id)
    expect(bookTerms(db, 'bk')).toHaveLength(1)
    await deleteSource(db, 'bk', { uploadsDir: '', booksDir })
    expect(db.prepare('SELECT count(*) AS n FROM book_terms').get()).toEqual({ n: 0 })
  })
})

describe('save_key_terms', () => {
  it('saves terms placed at the paragraph they cite', async () => {
    const { db, platter, inode } = await setup()
    const run = (terms: { term: string; definition: string; cite: string }[]) =>
      termsTool().run(createToolContext(db, 'default'), { book: 'bk', terms })
    expect(
      await run([
        { term: 'Platter', definition: 'A spinning surface.', cite: `bk:${DISKS}#${platter}` },
        { term: 'Inode', definition: 'Holds metadata.', cite: `bk:${DISKS}#${inode}` },
      ]),
    ).toBe(
      'Saved 2 new terms for "Book": Platter, Inode. The Reader marks them in the text and the chapter contents page lists them.',
    )
    expect(
      await run([{ term: 'inode', definition: 'File metadata.', cite: `bk:${DISKS}#${inode}` }]),
    ).toContain('Saved 0 new terms and updated 1')
    expect(bookTerms(db, 'bk')).toMatchObject([
      { term: 'inode', chapter: 'ch06', file: DISKS, block: inode },
      { term: 'Platter', chapter: 'ch06', file: DISKS, block: platter },
    ])
  })

  it('refuses cites outside the book, without a block, or that do not resolve', async () => {
    const { db } = await setup()
    const other = createNotebook(db, { name: 'Other' })
    const run = (cite: string, notebookId = 'default', book = 'bk') =>
      termsTool().run(createToolContext(db, notebookId), {
        book,
        terms: [{ term: 'Platter', definition: 'A surface.', cite }],
      })
    await expect(run(`bk:${DISKS}#b000000`, other.id)).rejects.toThrow('there is no book "bk"')
    await expect(run(`bk:${DISKS}#L7`)).rejects.toThrow('cite a paragraph of bk by block ref')
    await expect(run(`elsewhere:${DISKS}#b123456`)).rejects.toThrow('by block ref')
    await expect(run('nonsense')).rejects.toThrow('by block ref')
    await expect(run(`bk:${DISKS}#bfffffff`)).rejects.toThrow('Not saved')
    expect(bookTerms(db, 'bk')).toEqual([])
  })

  it('serves and removes a book terms in its own notebook only', async () => {
    const { db, platter } = await setup()
    const [term] = saveTerms(db, {
      notebookId: 'default',
      bookId: 'bk',
      threadId: null,
      terms: [{ term: 'Platter', definition: 'A surface.', ...at(platter) }],
    }).saved
    const other = createNotebook(db, { name: 'Other' })
    const app = createApp({ db, providers: [], watchers: new Map(), startWatcher: async () => {} })
    const url = 'http://127.0.0.1:4321/api/notebooks'
    const res = await app.request(`${url}/default/books/bk/terms`)
    expect(res.status).toBe(200)
    expect(await res.json()).toMatchObject([{ term: 'Platter', block: platter }])
    expect((await app.request(`${url}/${other.id}/books/bk/terms`)).status).toBe(404)
    const remove = (notebook: string) =>
      app.request(`${url}/${notebook}/books/bk/terms/${term?.id}`, { method: 'DELETE' })
    expect((await remove(other.id)).status).toBe(404)
    expect((await remove('default')).status).toBe(200)
    expect((await remove('default')).status).toBe(404)
  })
})

describe('record_term_results', () => {
  function resultsTool() {
    const found = corvusTools.find((t) => t.name === 'record_term_results')
    if (!found) throw new Error('Missing tool: record_term_results')
    return found
  }

  it('keeps the last result per term and counts the slips', async () => {
    const { db, platter, inode } = await setup()
    saveTerms(db, {
      notebookId: 'default',
      bookId: 'bk',
      threadId: null,
      terms: [
        { term: 'Platter', definition: 'A surface.', ...at(platter) },
        { term: 'Inode', definition: 'File metadata.', ...at(inode) },
      ],
    })
    expect(bookTerms(db, 'bk').map((t) => t.grasp)).toEqual([null, null])
    recordTermResults(
      db,
      'bk',
      [
        { term: 'platter', result: 'missed' },
        { term: 'INODE', result: 'knew' },
      ],
      () => new Date(1000),
    )
    const later = recordTermResults(
      db,
      'bk',
      [
        { term: 'Platter', result: 'muddled' },
        { term: 'Spindle', result: 'knew' },
      ],
      () => new Date(2000),
    )
    expect(later.unknown).toEqual(['Spindle'])
    expect(bookTerms(db, 'bk')).toMatchObject([
      { term: 'Inode', grasp: { last: 'knew', tested: 1, slipped: 0 } },
      {
        term: 'Platter',
        grasp: { last: 'muddled', tested: 2, slipped: 2, testedAt: new Date(2000).toISOString() },
      },
    ])
    expect(
      bookTerms(db, 'bk')
        .filter(isShakyTerm)
        .map((t) => t.term),
    ).toEqual(['Platter'])
    saveTerms(db, {
      notebookId: 'default',
      bookId: 'bk',
      threadId: null,
      terms: [{ term: 'platter', definition: 'One spinning surface.', ...at(platter) }],
    })
    expect(bookTerms(db, 'bk')[1]?.grasp?.last).toBe('muddled')
  })

  it('records through the tool, and refuses when no term matches', async () => {
    const { db, platter } = await setup()
    saveTerms(db, {
      notebookId: 'default',
      bookId: 'bk',
      threadId: null,
      terms: [{ term: 'Platter', definition: 'A surface.', ...at(platter) }],
    })
    const run = (results: { term: string; result: 'knew' | 'muddled' | 'missed' }[]) =>
      resultsTool().run(createToolContext(db, 'default'), { book: 'bk', results })
    expect(
      await run([
        { term: 'Platter', result: 'missed' },
        { term: 'Spindle', result: 'knew' },
      ]),
    ).toBe(
      'Recorded 1 term result. Marked shaky in the Terms tab: Platter. They come back in Daily review (missed ones after 1 day, muddled ones after 3 days). Not in the glossary, so not recorded: Spindle.',
    )
    expect(await run([{ term: 'platter', result: 'knew' }])).toBe(
      'Recorded 1 term result. All of them known this time. Known again after slipping before: Platter. They come back in Daily review to check they stuck (after 7, then 21 days) and settle once known 3 times in a row.',
    )
    await expect(run([{ term: 'Spindle', result: 'knew' }])).rejects.toThrow(
      'has no key term named "Spindle"',
    )
    const other = createNotebook(db, { name: 'Other' })
    await expect(
      resultsTool().run(createToolContext(db, other.id), {
        book: 'bk',
        results: [{ term: 'Platter', result: 'knew' }],
      }),
    ).rejects.toThrow('there is no book "bk"')
  })
})

describe('term streak migration', () => {
  it('starts terms last known at a streak of one, and others at zero', async () => {
    const migrations = new URL('../store/migrations/', import.meta.url)
    const upTo38 = await tempDir('corvus-migrations-')
    for (const name of readdirSync(migrations).filter((n) => n.endsWith('.sql') && n < '0039')) {
      copyFileSync(new URL(name, migrations), join(upTo38, name))
    }
    const db = new DatabaseSync(':memory:')
    migrate(db, pathToFileURL(`${upTo38}/`))
    db.exec(
      "INSERT INTO sources (id, kind, root_path, notebook_id) VALUES ('bk', 'book', '/b', 'default')",
    )
    const insert = db.prepare(
      `INSERT INTO book_terms (id, notebook_id, book_id, term, term_key, definition, chapter, file,
         block, created_at, updated_at, grasp, tested_count, slipped_count, tested_at)
       VALUES (?, 'default', 'bk', ?, ?, 'd', 'ch', 'f', 'b', 't', 't', ?, 1, ?, 't')`,
    )
    insert.run('1', 'Known', 'known', 'knew', 1)
    insert.run('2', 'Muddled', 'muddled', 'muddled', 1)
    insert.run('3', 'Untested', 'untested', null, 0)
    migrate(db)
    expect(db.prepare('SELECT id, known_streak FROM book_terms ORDER BY id').all()).toEqual([
      { id: '1', known_streak: 1 },
      { id: '2', known_streak: 0 },
      { id: '3', known_streak: 0 },
    ])
    db.close()
  })
})

describe('due key terms', () => {
  const DAY = 24 * 60 * 60 * 1000

  it('brings a missed term back after a day and a muddled one after three', () => {
    const testedAt = '2026-12-01T10:00:00.000Z'
    const grasp = (last: 'knew' | 'muddled' | 'missed') => ({
      grasp: {
        last,
        tested: 1,
        slipped: last === 'knew' ? 0 : 1,
        streak: last === 'knew' ? 1 : 0,
        testedAt,
      },
    })
    expect(termDueAt(grasp('missed'))).toBe('2026-12-02T10:00:00.000Z')
    expect(termDueAt(grasp('muddled'))).toBe('2026-12-04T10:00:00.000Z')
    expect(termDueAt(grasp('knew'))).toBeNull()
    expect(termDueAt({ grasp: null })).toBeNull()
  })

  it('lists due shaky terms across the notebook with titles, and when the next one is due', async () => {
    const { db, platter, inode } = await setup()
    saveTerms(db, {
      notebookId: 'default',
      bookId: 'bk',
      threadId: null,
      terms: [
        { term: 'Platter', definition: 'A surface.', ...at(platter) },
        { term: 'Inode', definition: 'File metadata.', ...at(inode) },
        { term: 'Sector', definition: 'A slice of a track.', ...at(platter) },
        {
          term: 'Spindle',
          definition: 'The axle.',
          chapter: 'ch06',
          file: 'ch06/09-gone.md',
          block: 'b1',
        },
      ],
    })
    const start = Date.parse('2026-12-01T10:00:00.000Z')
    recordTermResults(
      db,
      'bk',
      [
        { term: 'Platter', result: 'missed' },
        { term: 'Inode', result: 'muddled' },
        { term: 'Sector', result: 'knew' },
        { term: 'Spindle', result: 'missed' },
      ],
      () => new Date(start),
    )
    const due = await notebookDueTerms(db, 'default', new Date(start + 2 * DAY))
    expect(due).toMatchObject({
      items: [
        {
          term: 'Platter',
          definition: 'A surface.',
          file: DISKS,
          block: platter,
          bookId: 'bk',
          bookTitle: 'Book',
          chapterTitle: 'Chapter 6: Files',
          dueAt: new Date(start + DAY).toISOString(),
          grasp: { last: 'missed' },
        },
      ],
      nextDueAt: new Date(start + 3 * DAY).toISOString(),
    })
    expect(due.items).toHaveLength(1)
    const later = await notebookDueTerms(db, 'default', new Date(start + 3 * DAY))
    expect(later.items.map((t) => t.term)).toEqual(['Platter', 'Inode'])
    expect(later.nextDueAt).toBeNull()

    recordTermResults(
      db,
      'bk',
      [{ term: 'Platter', result: 'knew' }],
      () => new Date(start + 3 * DAY),
    )
    expect(
      (await notebookDueTerms(db, 'default', new Date(start + 3 * DAY))).items.map((t) => t.term),
    ).toEqual(['Inode'])
    const other = createNotebook(db, { name: 'Other' })
    expect(await notebookDueTerms(db, other.id, new Date(start + 9 * DAY))).toEqual({
      items: [],
      nextDueAt: null,
    })
  })

  it('checks a term known after slipping 7 and then 21 days later, until known 3 times in a row', async () => {
    const { db, platter, inode } = await setup()
    saveTerms(db, {
      notebookId: 'default',
      bookId: 'bk',
      threadId: null,
      terms: [
        { term: 'Platter', definition: 'A surface.', ...at(platter) },
        { term: 'Inode', definition: 'File metadata.', ...at(inode) },
      ],
    })
    const start = Date.parse('2026-12-01T10:00:00.000Z')
    const record = (term: string, result: 'knew' | 'muddled' | 'missed', day: number) =>
      recordTermResults(db, 'bk', [{ term, result }], () => new Date(start + day * DAY)).recorded[0]
    const dueDay = (term: ReturnType<typeof record>) => {
      const dueAt = term ? termDueAt(term) : null
      return dueAt === null ? null : (Date.parse(dueAt) - start) / DAY
    }

    expect(dueDay(record('Inode', 'knew', 0))).toBeNull()
    expect(dueDay(record('Inode', 'knew', 5))).toBeNull()

    expect(dueDay(record('Platter', 'missed', 0))).toBe(1)
    const once = record('Platter', 'knew', 1)
    expect(once?.grasp).toMatchObject({ last: 'knew', slipped: 1, streak: 1 })
    expect(isShakyTerm(once ?? { grasp: null })).toBe(false)
    expect(isConfirmingTerm(once ?? { grasp: null })).toBe(true)
    expect(dueDay(once)).toBe(8)
    expect(dueDay(record('Platter', 'knew', 8))).toBe(29)
    const settled = record('Platter', 'knew', 29)
    expect(settled?.grasp).toMatchObject({ streak: 3, tested: 4, slipped: 1 })
    expect(isConfirmingTerm(settled ?? { grasp: null })).toBe(false)
    expect(dueDay(settled)).toBeNull()

    expect(record('Platter', 'muddled', 60)?.grasp?.streak).toBe(0)
    expect(dueDay(record('Platter', 'knew', 63))).toBe(70)

    const due = await notebookDueTerms(db, 'default', new Date(start + 70 * DAY))
    expect(due.items.map((t) => [t.term, t.dueAt])).toEqual([
      ['Platter', new Date(start + 70 * DAY).toISOString()],
    ])
    expect(await notebookDueTerms(db, 'default', new Date(start + 69 * DAY))).toEqual({
      items: [],
      nextDueAt: new Date(start + 70 * DAY).toISOString(),
    })
  })

  it('schedules the checks from the streak, only for terms that slipped', () => {
    const grasp = (streak: number, slipped: number) => ({
      grasp: {
        last: 'knew' as const,
        tested: streak + slipped,
        slipped,
        streak,
        testedAt: '2026-12-01T10:00:00.000Z',
      },
    })
    expect(termDueAt(grasp(1, 2))).toBe('2026-12-08T10:00:00.000Z')
    expect(termDueAt(grasp(2, 2))).toBe('2026-12-22T10:00:00.000Z')
    expect(termDueAt(grasp(3, 2))).toBeNull()
    expect(termDueAt(grasp(1, 0))).toBeNull()
  })

  it('serves the notebook due terms', async () => {
    const { db, platter } = await setup()
    saveTerms(db, {
      notebookId: 'default',
      bookId: 'bk',
      threadId: null,
      terms: [{ term: 'Platter', definition: 'A surface.', ...at(platter) }],
    })
    recordTermResults(db, 'bk', [{ term: 'Platter', result: 'missed' }], () => new Date(1000))
    const app = createApp({ db, providers: [], watchers: new Map(), startWatcher: async () => {} })
    const res = await app.request('http://127.0.0.1:4321/api/notebooks/default/terms/due')
    expect(res.status).toBe(200)
    expect(await res.json()).toMatchObject({
      items: [{ term: 'Platter', bookId: 'bk', chapterTitle: 'Chapter 6: Files' }],
      nextDueAt: null,
    })
    const missing = await app.request('http://127.0.0.1:4321/api/notebooks/nope/terms/due')
    expect(missing.status).toBe(404)
  })
})
