import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { addAsides, bodyRefs, listAsides, parseAsideFile, removeAside } from './asides.ts'
import { bookBlocks, buildBook } from './books.ts'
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
        '  explorer:',
        '    name: disk-geometry',
        '    preset: { focus: geometry, highlight: block }',
        '    sentence: Turn the disk.',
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
        '  title: Bad refs and explorer',
        '  body: See [here](bk:ch06/01-disks.md#b999999) and [there](bk:ch06/02-structure.md#L99).',
        '  explorer: { name: nope, preset: {}, sentence: x }',
        `- block: ${tracks.id}`,
        '  title: Bad preset',
        '  body: x',
        '  explorer: { name: disk-geometry, preset: { highlight: pizza }, sentence: x }',
      ].join('\n'),
    )
    const err = await addAsides(db, 'bk', entries).catch((e: Error) => e.message)
    expect(err).toContain('aside 2 (No block): bk has no block b000000')
    expect(err).toContain("aside 3 (Not a heading): a section aside hangs from a section's heading")
    expect(err).toContain('has no block b999999')
    expect(err).toContain('line range ends past the end of the file')
    expect(err).toContain('explorer: no explorer is named nope')
    expect(err).toContain('disk-geometry: highlight must be one of')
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
          '  explorer:',
          '    name: disk-geometry',
          '    preset: { focus: geometry, highlight: block }',
          '    sentence: Turn the disk.',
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
      explorer: {
        name: 'disk-geometry',
        preset: { focus: 'geometry', highlight: 'block' },
        sentence: 'Turn the disk.',
      },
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
    await deleteSource(db, 'bk', { uploadsDir: '', guidesDir: '', booksDir })
    expect(db.prepare('SELECT count(*) AS n FROM asides').get()).toEqual({ n: 0 })
  })
})

describe('bodyRefs', () => {
  it('finds link targets that name a source', () => {
    expect(
      bodyRefs('[a](bk:x.md#b123456) [b](https://x.y) [c](other:z.md)', new Set(['bk'])),
    ).toEqual(['bk:x.md#b123456'])
  })
})
