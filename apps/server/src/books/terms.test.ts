import { join } from 'node:path'
import { tempDir } from '@corvus/testing/server'
import { describe, expect, it } from 'vitest'
import { corvusTools, createToolContext } from '../agent/tools.ts'
import { createThread, deleteThread } from '../chat/threads.ts'
import { createApp } from '../http/app.ts'
import { createNotebook } from '../notebooks/notebooks.ts'
import { addSource, deleteSource, loadSource } from '../registry.ts'
import { writeBook } from '../sources/books.ts'
import { openMemoryDb } from '../store/db.ts'
import { buildBook } from './build.ts'
import { fileBlocks } from './split.ts'
import { bookTerms, removeTerm, saveTerms, termKey } from './terms.ts'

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
