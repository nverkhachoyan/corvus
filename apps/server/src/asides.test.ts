import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { corvusTools, createToolContext } from './agent/tools.ts'
import {
  addAsides,
  bodyRefs,
  createAside,
  listAsides,
  parseAsideFile,
  removeAside,
} from './asides.ts'
import { bookBlocks, buildBook } from './books.ts'
import { createThread } from './chat/threads.ts'
import { deleteExplorer, insertExplorer, listExplorers } from './explorers.ts'
import { createApp } from './http/app.ts'
import { createNotebook } from './notebooks.ts'
import { addSource, deleteSource, loadSource } from './registry.ts'
import { blockRange, parseRef, writeBook } from './sources/index.ts'
import { openMemoryDb } from './store/index.ts'

const dirs: string[] = []
afterEach(async () => {
  await Promise.all(dirs.splice(0).map((d) => rm(d, { recursive: true, force: true })))
})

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

async function setup(text = CHAPTER) {
  const db = openMemoryDb()
  const dir = await mkdtemp(join(tmpdir(), 'corvus-asides-'))
  dirs.push(dir)
  const booksDir = join(dir, 'books')
  const built = buildBook({
    chapter: '06',
    transcription: { chapterFile: '06-files.md', text, bytes: Buffer.from(text), figures: [] },
    title: 'Book',
    author: 'Author',
    origin: { kind: 'transcription', folder: null },
  })
  const root = await writeBook(booksDir, 'bk', built.files)
  await addSource(db, { id: 'bk', notebookId: 'default', kind: 'book', rootPath: root })
  const blocks = await bookBlocks(await loadSource(db, 'bk'))
  const find = (start: string) => {
    const block = [...blocks.values()].find((b) =>
      built.split.sections
        .concat(built.split.front)
        .some((p) => p.blocks.some((x) => x.id === b.id && x.text.startsWith(start))),
    )
    if (!block) throw new Error(`no block ${start}`)
    return block
  }
  return { db, booksDir, built, blocks, find }
}

describe('bookBlocks and block refs', () => {
  it('reads every block back with its file, hash and what it heads', async () => {
    const { blocks, find } = await setup()
    expect(blocks.size).toBe(7)
    expect(find('# Chapter').heads).toBe('chapter')
    expect(find('## Disks').heads).toBe('section')
    expect(find('Tracks').file).toBe('ch06/01-disks.md')
    expect(find('Tracks').heads).toBeNull()
  })

  it('parses #b refs and finds the lines a block holds', () => {
    expect(parseRef('bk:ch06/01-disks.md#b5d20aa')).toEqual({
      sourceId: 'bk',
      path: 'ch06/01-disks.md',
      block: 'b5d20aa',
    })
    const text = '<!-- b:aaaaaa -->\n## Disks\n\n<!-- b:bbbbbb -->\nOne\ntwo\n\n<a id="x"></a>\n'
    expect(blockRange(text, 'bbbbbbb')).toEqual({ start: 5, end: 6 })
    expect(blockRange(text, 'baaaaaa')).toEqual({ start: 2, end: 2 })
    expect(blockRange(text, 'bcccccc')).toBeNull()
  })
})

describe('parseAsideFile', () => {
  it('reads a list of entries with defaults', () => {
    const [entry] = parseAsideFile(
      [
        '- block: b5d20aa',
        '  title: See the geometry',
        '  body: A block is one or more sectors.',
      ].join('\n'),
    )
    expect(entry).toMatchObject({ scope: 'paragraph', kind: 'explain', by: 'corvus' })
  })

  it('reports every problem', () => {
    expect(() => parseAsideFile('- block: nope\n  title: ""\n')).toThrow(/block.*\n.*title/s)
  })
})

describe('addAsides and listAsides', () => {
  it('checks every entry before writing any', async () => {
    const { db, find } = await setup()
    const tracks = find('Tracks')
    const entries = parseAsideFile(
      [
        `- block: ${tracks.id}`,
        '  title: Fine',
        '  body: Fine.',
        '- block: b000000',
        '  title: No block',
        '  body: x',
        `- block: ${tracks.id}`,
        '  scope: section',
        '  title: Not a heading',
        '  body: x',
        `- block: ${tracks.id}`,
        '  title: Bad refs',
        '  body: See [here](bk:ch06/01-disks.md#b999999) and [there](bk:ch06/02-structure.md#L99).',
      ].join('\n'),
    )
    const err = await addAsides(db, 'bk', entries).catch((e: Error) => e.message)
    expect(err).toContain('aside 2 (No block): bk has no block b000000')
    expect(err).toContain("aside 3 (Not a heading): a section aside hangs from a section's heading")
    expect(err).toContain('has no block b999999')
    expect(err).toContain('line range ends past the end of the file')
    expect(err).not.toContain('aside 1')
    expect(await listAsides(db, 'bk')).toEqual([])
  })

  it('stores asides with their cites, lists them by chapter and removes them', async () => {
    const { db, find } = await setup()
    const tracks = find('Tracks')
    const platter = find('A platter')
    const disks = find('## Disks')
    const ids = await addAsides(
      db,
      'bk',
      parseAsideFile(
        [
          `- block: ${tracks.id}`,
          '  title: See the geometry',
          `  body: Sectors sit on tracks ([p. 248](bk:ch06/01-disks.md#${platter.id})).`,
          '  outside: [{ title: Seagate, url: "https://example.com/hdd" }]',
          `- block: ${disks.id}`,
          '  scope: section',
          '  kind: update',
          '  title: SSDs',
          '  body: Most new disks have no platters.',
        ].join('\n'),
      ),
      () => new Date('2026-11-29T10:00:00Z'),
    )
    expect(ids).toHaveLength(2)
    const [geometry, ssd] = await listAsides(db, 'bk', 'ch06')
    expect(geometry).toMatchObject({
      block: tracks.id,
      file: 'ch06/01-disks.md',
      scope: 'paragraph',
      kind: 'explain',
      cites: [`bk:ch06/01-disks.md#${tracks.id}`, `bk:ch06/01-disks.md#${platter.id}`],
      outside: [{ title: 'Seagate', url: 'https://example.com/hdd', by: null }],
      explorer: null,
      sourceThreadId: null,
      createdAt: '2026-11-29T10:00:00.000Z',
      createdBy: 'corvus',
      stale: false,
      missing: false,
    })
    expect(ssd).toMatchObject({ scope: 'section', kind: 'update', stale: false })
    expect(await listAsides(db, 'bk', 'ch07')).toEqual([])

    expect(removeAside(db, ids[1] ?? '')).toBe(true)
    expect(removeAside(db, 'nope')).toBe(false)
    expect(await listAsides(db, 'bk')).toHaveLength(1)
  })

  it('goes when its book goes', async () => {
    const { db, booksDir, find } = await setup()
    await addAsides(
      db,
      'bk',
      parseAsideFile(`- block: ${find('Tracks').id}\n  title: T\n  body: B\n`),
    )
    await deleteSource(db, 'bk', { uploadsDir: '', booksDir })
    expect(db.prepare('SELECT count(*) AS n FROM asides').get()).toEqual({ n: 0 })
  })
})

function pinAside() {
  const found = corvusTools.find((t) => t.name === 'pin_aside')
  if (!found) throw new Error('Missing tool: pin_aside')
  return found
}

function explorer(db: ReturnType<typeof openMemoryDb>, notebookId = 'default', threadId?: string) {
  return insertExplorer(db, {
    notebookId,
    threadId: threadId ?? null,
    title: 'Disk geometry',
    caption: 'Turn the disk.',
    html: '<p>disk</p>',
    model: null,
  })
}

describe('createAside', () => {
  it('pins to a block id, a block ref or the block holding a line ref', async () => {
    const { db, find } = await setup()
    const tracks = find('Tracks')
    const platter = find('A platter')
    const at = (where: string) =>
      createAside(db, 'bk', { at: where, title: 'T', body: 'B', by: 'corvus' })
    expect(await at(tracks.id)).toMatchObject({ block: tracks.id, file: 'ch06/01-disks.md' })
    expect((await at(`bk:ch06/01-disks.md#${platter.id}`)).block).toBe(platter.id)
    const text = await (await loadSource(db, 'bk')).read('ch06/01-disks.md')
    const range = blockRange(text, tracks.id)
    expect((await at(`bk:ch06/01-disks.md#L${range?.start}-${range?.end}`)).block).toBe(tracks.id)
    expect((await at('bk:ch06/01-disks.md')).block).toBe(find('## Disks').id)
    await expect(at('b000000')).rejects.toThrow('bk has no block b000000')
    await expect(at(`bk:ch06/02-structure.md#${tracks.id}`)).rejects.toThrow('has no block')
    await expect(at('other:x.md#L1-2')).rejects.toThrow('is not in bk')
    await expect(at('bk:ch06/99-none.md')).rejects.toThrow('bk has no file ch06/99-none.md')
  })

  it('mounts a built explorer of the same notebook and names its chat', async () => {
    const { db, find } = await setup()
    const thread = createThread(db, { notebookId: 'default' })
    const id = explorer(db, 'default', thread.id)
    const pinned = await createAside(db, 'bk', {
      at: find('Tracks').id,
      title: 'See the geometry',
      body: 'Turn the disk.',
      explorerId: id,
      sourceThreadId: thread.id,
      by: 'corvus',
    })
    const [aside] = await listAsides(db, 'bk')
    expect(aside).toMatchObject({
      id: pinned.id,
      explorer: { id, title: 'Disk geometry', caption: 'Turn the disk.', kitVersion: 'v3' },
      sourceThreadId: thread.id,
    })
    expect(listExplorers(db, 'default')).toMatchObject([
      {
        id,
        pins: [
          { asideId: pinned.id, bookId: 'bk', block: find('Tracks').id, file: 'ch06/01-disks.md' },
        ],
      },
    ])

    // Deleting the explorer keeps the aside's note.
    expect(deleteExplorer(db, id)).toBe(true)
    expect((await listAsides(db, 'bk'))[0]).toMatchObject({ id: pinned.id, explorer: null })
    expect(listExplorers(db, 'default')).toEqual([])
  })

  it("refuses another notebook's explorer or chat", async () => {
    const { db, find } = await setup()
    const other = createNotebook(db, { name: 'Other' })
    const thread = createThread(db, { notebookId: other.id })
    const base = { at: find('Tracks').id, title: 'T', body: 'B', by: 'corvus' }
    await expect(
      createAside(db, 'bk', { ...base, explorerId: explorer(db, other.id) }),
    ).rejects.toThrow('no explorer')
    await expect(createAside(db, 'bk', { ...base, sourceThreadId: thread.id })).rejects.toThrow(
      'no chat',
    )
    await expect(createAside(db, 'nope', base)).rejects.toThrow('Unknown book: nope')
    expect(await listAsides(db, 'bk')).toEqual([])
  })
})

describe('aside and explorer routes', () => {
  it('pins, lists and removes an aside, and lists and deletes explorers', async () => {
    const { db, find } = await setup()
    const id = explorer(db)
    const app = createApp({ db, providers: [], watchers: new Map(), startWatcher: async () => {} })
    const base = 'http://127.0.0.1:4321/api'
    const post = (body: unknown) =>
      app.request(`${base}/notebooks/default/books/bk/asides`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      })
    const created = await post({ at: find('Tracks').id, title: 'T', body: 'B', explorerId: id })
    expect(created.status).toBe(201)
    const pinned: unknown = await created.json()
    expect(pinned).toMatchObject({
      bookId: 'bk',
      block: find('Tracks').id,
      file: 'ch06/01-disks.md',
    })
    expect((await post({ at: 'b000000', title: 'T', body: 'B' })).status).toBe(400)
    expect((await post({ at: find('Tracks').id, title: '', body: 'B' })).status).toBe(400)

    const listed: unknown = await (await app.request(`${base}/notebooks/default/explorers`)).json()
    expect(listed).toMatchObject([{ id, pins: [{ bookId: 'bk' }] }])

    const [aside] = await listAsides(db, 'bk')
    const del = await app.request(`${base}/asides/${aside?.id}`, { method: 'DELETE' })
    expect(del.status).toBe(200)
    expect((await app.request(`${base}/asides/${aside?.id}`, { method: 'DELETE' })).status).toBe(
      404,
    )
    expect((await app.request(`${base}/explorers/${id}`, { method: 'DELETE' })).status).toBe(200)
    expect((await app.request(`${base}/explorers/${id}`, { method: 'DELETE' })).status).toBe(404)
  })
})

describe('listExplorers', () => {
  it('leaves out explorers that failed or were replaced, newest first', async () => {
    const { db } = await setup()
    const failed = explorer(db)
    db.prepare('UPDATE explorers SET report_json = ?, created_at = ? WHERE id = ?').run(
      JSON.stringify({ status: 'errors', errors: [], at: 'x' }),
      '2026-01-01T00:00:00Z',
      failed,
    )
    const first = explorer(db)
    db.prepare("UPDATE explorers SET created_at = '2026-01-02T00:00:00Z' WHERE id = ?").run(first)
    const revised = insertExplorer(db, {
      notebookId: 'default',
      threadId: null,
      title: 'Revised',
      caption: 'c',
      html: '<p>x</p>',
      model: null,
      replaces: first,
    })
    expect(listExplorers(db, 'default').map((e) => e.id)).toEqual([revised])
  })
})

describe('pin_aside', () => {
  it('pins to a real block and names the chat it came from', async () => {
    const { db, find } = await setup()
    const thread = createThread(db, { notebookId: 'default' })
    const ctx = createToolContext(db, 'default', { threadId: thread.id, model: null })
    const id = explorer(db, 'default', thread.id)
    const result = await pinAside().run(ctx, {
      book: 'bk',
      block: find('Tracks').id,
      title: 'See the geometry',
      body: 'Sectors sit on tracks.',
      explorerId: id,
    })
    expect(result).toMatch(
      /^Pinned aside "See the geometry" \(id [0-9a-f]{8}\) to bk:ch06\/01-disks\.md#b/,
    )
    expect(await listAsides(db, 'bk')).toMatchObject([
      { title: 'See the geometry', explorer: { id }, sourceThreadId: thread.id, kind: 'explain' },
    ])
  })

  it('rejects a bad book, block or explorer', async () => {
    const { db, find } = await setup()
    const other = createNotebook(db, { name: 'Other' })
    const ctx = createToolContext(db, 'default')
    const run = (args: { book?: string; block?: string; explorerId?: string }) =>
      pinAside().run(ctx, {
        book: args.book ?? 'bk',
        block: args.block ?? find('Tracks').id,
        title: 'T',
        body: 'B',
        ...(args.explorerId ? { explorerId: args.explorerId } : {}),
      })
    await expect(run({ book: 'nope' })).rejects.toThrow('Not pinned: there is no book "nope"')
    await expect(run({ block: 'b000000' })).rejects.toThrow('Not pinned: bk has no block b000000')
    await expect(run({ explorerId: explorer(db, other.id) })).rejects.toThrow(
      'Not pinned: there is no explorer',
    )
    expect(await listAsides(db, 'bk')).toEqual([])
  })
})

describe('bodyRefs', () => {
  it('finds link targets that name a source', () => {
    expect(
      bodyRefs('[a](bk:x.md#b123456) [b](https://x.y) [c](other:z.md)', new Set(['bk'])),
    ).toEqual(['bk:x.md#b123456'])
  })
})
