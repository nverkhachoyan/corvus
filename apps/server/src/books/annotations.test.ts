import { join } from 'node:path'
import { tempDir } from '@corvus/testing/server'
import { describe, expect, it } from 'vitest'
import { createApp } from '../http/app.ts'
import { createNotebook } from '../notebooks/notebooks.ts'
import { addSource, deleteSource, loadSource } from '../registry.ts'
import { writeBook } from '../sources/books.ts'
import { openMemoryDb } from '../store/db.ts'
import {
  bookProgress,
  createAnnotation,
  deleteAnnotation,
  listAnnotations,
  listTags,
  normalizeTags,
  saveProgress,
  updateAnnotation,
} from './annotations.ts'
import { buildBook } from './build.ts'
import { bookBlocks } from './meta.ts'

const CHAPTER = [
  '# Chapter 6: Files',
  '',
  'Intro.',
  '',
  '## Disks',
  '',
  'A platter has two surfaces.',
  '',
  'Tracks hold sectors.',
  '',
  '## Structure',
  '',
  'Block groups.',
  '',
].join('\n')

async function setup() {
  const db = openMemoryDb()
  const dir = await tempDir('corvus-annotations-')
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
  const blocks = [...(await bookBlocks(await loadSource(db, 'bk'))).values()]
  const find = (file: string, n: number) => {
    const block = blocks.filter((b) => b.file === file)[n]
    if (!block) throw new Error(`no block ${n} in ${file}`)
    return block
  }
  return { db, booksDir, find }
}

describe('annotations', () => {
  it('normalizes tags', () => {
    expect(normalizeTags(['#Key', 'key', ' revisit later ', '', 'x'.repeat(41)])).toEqual([
      'key',
      'revisit-later',
    ])
  })

  it('marks blocks, lists them in book order with filters, and updates and deletes them', async () => {
    const { db, find } = await setup()
    const tracks = find('ch06/01-disks.md', 2)
    const platter = find('ch06/01-disks.md', 1)
    const groups = find('ch06/02-structure.md', 1)
    const a = await createAnnotation(db, 'default', {
      sourceId: 'bk',
      block: tracks.id,
      tags: ['confused'],
      note: '  Why sectors?  ',
      quote: 'hold   sectors',
    })
    expect(a).toMatchObject({
      path: 'ch06/01-disks.md',
      block: tracks.id,
      tags: ['confused'],
      note: 'Why sectors?',
      quote: 'hold sectors',
      stale: false,
    })
    await createAnnotation(db, 'default', { sourceId: 'bk', block: platter.id, tags: ['key'] })
    await createAnnotation(db, 'default', { sourceId: 'bk', block: groups.id, tags: ['key'] })

    const all = await listAnnotations(db, 'default')
    expect(all.map((x) => x.block)).toEqual([platter.id, tracks.id, groups.id])
    expect((await listAnnotations(db, 'default', { tag: 'key' })).map((x) => x.block)).toEqual([
      platter.id,
      groups.id,
    ])
    expect(await listAnnotations(db, 'default', { chapter: 'ch07' })).toEqual([])
    expect(await listAnnotations(db, 'default', { path: 'ch06/02-structure.md' })).toHaveLength(1)
    expect(listTags(db, 'default')).toEqual([
      { tag: 'key', count: 2 },
      { tag: 'confused', count: 1 },
    ])

    expect(updateAnnotation(db, a.id, { tags: ['revisit'], note: '' })).toBe(true)
    expect((await listAnnotations(db, 'default', { id: a.id }))[0]).toMatchObject({
      tags: ['revisit'],
      note: '',
      quote: 'hold sectors',
    })
    expect(deleteAnnotation(db, a.id)).toBe(true)
    expect(deleteAnnotation(db, a.id)).toBe(false)
    expect(await listAnnotations(db, 'default')).toHaveLength(2)
  })

  it("refuses a missing block or another notebook's book, and goes with its book", async () => {
    const { db, booksDir, find } = await setup()
    const other = createNotebook(db, { name: 'Other' })
    await expect(
      createAnnotation(db, 'default', { sourceId: 'bk', block: 'b000000' }),
    ).rejects.toThrow('bk has no block b000000')
    await expect(
      createAnnotation(db, other.id, { sourceId: 'bk', block: find('ch06/01-disks.md', 1).id }),
    ).rejects.toThrow('Unknown book: bk')
    await createAnnotation(db, 'default', { sourceId: 'bk', block: find('ch06/01-disks.md', 1).id })
    db.prepare("UPDATE annotations SET block_hash = 'old'").run()
    expect((await listAnnotations(db, 'default'))[0]?.stale).toBe(true)
    await deleteSource(db, 'bk', { uploadsDir: '', booksDir })
    expect(db.prepare('SELECT count(*) AS n FROM annotations').get()).toEqual({ n: 0 })
  })
})

describe('reading progress', () => {
  it('keeps the last section, opened sections, scroll per section and top block', async () => {
    const { db } = await setup()
    const at = (iso: string) => () => new Date(iso)
    saveProgress(
      db,
      'default',
      'bk',
      'ch06',
      { file: 'ch06/01-disks.md' },
      at('2026-12-01T10:00:00Z'),
    )
    saveProgress(
      db,
      'default',
      'bk',
      'ch06',
      { file: 'ch06/01-disks.md', scrollY: 420.4, block: 'b123456' },
      at('2026-12-01T10:01:00Z'),
    )
    const saved = saveProgress(
      db,
      'default',
      'bk',
      'ch06',
      { file: 'ch06/02-structure.md' },
      at('2026-12-01T10:02:00Z'),
    )
    expect(saved).toEqual({
      chapter: 'ch06',
      lastFile: 'ch06/02-structure.md',
      block: 'b123456',
      opened: ['ch06/01-disks.md', 'ch06/02-structure.md'],
      scroll: { 'ch06/01-disks.md': 420 },
      updatedAt: '2026-12-01T10:02:00.000Z',
    })
    saveProgress(db, 'default', 'bk', 'ch07', { file: 'ch07/01-x.md' }, at('2026-12-01T11:00:00Z'))
    expect(bookProgress(db, 'bk').map((p) => p.chapter)).toEqual(['ch07', 'ch06'])
  })
})

describe('annotation and progress routes', () => {
  it('serves CRUD for annotations, tags and progress', async () => {
    const { db, find } = await setup()
    const app = createApp({ db, providers: [], watchers: new Map(), startWatcher: async () => {} })
    const base = 'http://127.0.0.1:4321/api'
    const json = (method: string, body: unknown) => ({
      method,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    })
    const block = find('ch06/01-disks.md', 1).id
    const created = await app.request(
      `${base}/notebooks/default/annotations`,
      json('POST', { sourceId: 'bk', block, tags: ['key'], note: 'Remember' }),
    )
    expect(created.status).toBe(201)
    const { id } = z(await created.json())
    const patched = await app.request(
      `${base}/annotations/${id}`,
      json('PATCH', { tags: ['confused'] }),
    )
    expect(await patched.json()).toMatchObject({ id, tags: ['confused'], note: 'Remember' })
    const listed = await app.request(`${base}/notebooks/default/annotations?tag=confused`)
    expect(await listed.json()).toHaveLength(1)
    const tags = await app.request(`${base}/notebooks/default/annotations/tags`)
    expect(await tags.json()).toEqual([{ tag: 'confused', count: 1 }])
    expect(
      (
        await app.request(
          `${base}/notebooks/default/annotations`,
          json('POST', { sourceId: 'bk', block: 'b000000' }),
        )
      ).status,
    ).toBe(400)
    expect((await app.request(`${base}/annotations/${id}`, { method: 'DELETE' })).status).toBe(200)
    expect(
      (await app.request(`${base}/annotations/${id}`, json('PATCH', { note: 'x' }))).status,
    ).toBe(404)

    const put = await app.request(
      `${base}/notebooks/default/books/bk/progress/ch06`,
      json('PUT', { file: 'ch06/01-disks.md', scrollY: 300 }),
    )
    expect(await put.json()).toMatchObject({
      lastFile: 'ch06/01-disks.md',
      scroll: { 'ch06/01-disks.md': 300 },
    })
    expect(
      (
        await app.request(
          `${base}/notebooks/default/books/bk/progress/ch07`,
          json('PUT', { file: 'ch06/01-disks.md' }),
        )
      ).status,
    ).toBe(400)
    const missing = await app.request(
      `${base}/notebooks/default/books/bk/progress/ch06`,
      json('PUT', { file: 'ch06/99-nowhere.md' }),
    )
    expect(missing.status).toBe(404)
    expect(await missing.json()).toEqual({ error: 'Unknown section: ch06/99-nowhere.md' })
    const got = await app.request(`${base}/notebooks/default/books/bk/progress`)
    expect(await got.json()).toMatchObject([{ opened: ['ch06/01-disks.md'] }])
    expect(db.prepare('SELECT file FROM section_opens').all()).toEqual([
      { file: 'ch06/01-disks.md' },
    ])
  })
})

function z(value: unknown): { id: string } {
  if (
    typeof value === 'object' &&
    value !== null &&
    'id' in value &&
    typeof value.id === 'string'
  ) {
    return { id: value.id }
  }
  throw new Error('no id')
}
