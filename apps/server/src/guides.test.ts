import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  addGuide,
  checkGuideExplorers,
  explorerBlocks,
  guideLinks,
  parseGuideMeta,
  readGuide,
} from './guides.ts'
import { search } from './index/index.ts'
import { addSource, deleteSource, getSource, loadSource } from './registry.ts'
import { openMemoryDb } from './store/index.ts'

const dirs: string[] = []
async function tempDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'corvus-guide-add-'))
  dirs.push(dir)
  return dir
}

afterEach(async () => {
  await Promise.all(dirs.splice(0).map((d) => rm(d, { recursive: true, force: true })))
})

const META = [
  'title: "Chapter 6: Filesystems"',
  'summary: Disks up to stat().',
  'book: { source: book, path: ch06.md, pages: 247–310 }',
  'origin: { kind: imported, site: "https://learn.example/ch06/" }',
  'sections:',
  '  - file: 01-groups.md',
  '    title: Block groups',
  '    pages: 253–257',
  '    status: reviewed',
  '    objectives: [Explain block groups.]',
  '    sources:',
  '      - { id: ext4, short: ext4 docs, title: ext4 layout, url: "https://docs.example/ext4" }',
].join('\n')

const BOOK = ['# Chapter 6', '', 'Block groups hold inode tables.', 'Superblocks have backups.', '']

/** A database with a `book` folder source, plus an empty folder to prepare a guide in. */
async function setup() {
  const base = await tempDir()
  const bookDir = join(base, 'book')
  await mkdir(bookDir)
  await writeFile(join(bookDir, 'ch06.md'), BOOK.join('\n'))
  const db = openMemoryDb()
  await addSource(db, { notebookId: 'default', id: 'book', kind: 'folder', rootPath: bookDir })
  const prepared = join(base, 'prepared')
  await mkdir(prepared)
  return { db, base, prepared, guidesDir: join(base, 'data', 'guides') }
}

describe('guideLinks', () => {
  it('tells source refs from links between sections and leaves URLs alone', () => {
    const text =
      'See [p. 259](book:ch06.md#L3-4), [next](02-two.md#top), [docs](https://example.com/x), ' +
      '[mail](mailto:a@b.c), [here](#local) and [odd](other:thing).'
    expect(guideLinks(text, new Set(['book']))).toEqual({
      refs: ['book:ch06.md#L3-4'],
      relative: ['02-two.md'],
    })
  })
})

describe('explorerBlocks', () => {
  it('reads explorer blocks with plain and quoted attributes, skipping fenced code', () => {
    const text = [
      '::explorer{name=surface-map}',
      '',
      '::explorer[The disk]{name="disk-geometry" focus=timing highlight=\'block\'}',
      '```md',
      '::explorer{name=not-real}',
      '```',
      'Text with ::explorer{name=inline} is not a block.',
    ].join('\n')
    expect(explorerBlocks(text)).toEqual([
      { line: 1, attributes: { name: 'surface-map' } },
      { line: 3, attributes: { name: 'disk-geometry', focus: 'timing', highlight: 'block' } },
    ])
  })
})

describe('checkGuideExplorers', () => {
  it('names each block the catalog does not allow, with its file and line', () => {
    const files = [
      { name: 'guide.yaml', text: '::explorer{name=nope}' },
      {
        name: '01-a.md',
        text: [
          '::explorer{name=vfs-dispatch}',
          '::explorer{name=nope}',
          '::explorer{name=disk-geometry focus=sideways}',
          '::explorer{name=vfs-dispatch mode=fast}',
          '::explorer',
        ].join('\n'),
      },
    ]
    expect(checkGuideExplorers(files)).toEqual([
      '01-a.md:2: no explorer is named nope',
      '01-a.md:3: disk-geometry: focus must be one of all, geometry, timing',
      '01-a.md:4: vfs-dispatch has no parameter mode',
      '01-a.md:5: an explorer block needs a name, e.g. {name=disk-geometry}',
    ])
  })
})

describe('addGuide', () => {
  it('copies a checked guide, indexes it in the guide role, and replaces or removes it', async () => {
    const { db, prepared, guidesDir } = await setup()
    await writeFile(join(prepared, 'guide.yaml'), META)
    await writeFile(
      join(prepared, '01-groups.md'),
      '# Groups\n\nEach group keeps its own inode table [p. 259](book:ch06.md#L3).\n',
    )

    const result = await addGuide(db, {
      notebookId: 'default',
      id: 'ch06-guide',
      folder: prepared,
      guidesDir,
    })
    expect(result).toMatchObject({ files: 2, refs: 1, replaced: false })
    expect(getSource(db, 'ch06-guide')?.kind).toBe('guide')
    expect(await readGuide(await loadSource(db, 'ch06-guide'))).toEqual({
      id: 'ch06-guide',
      title: 'Chapter 6: Filesystems',
      summary: 'Disks up to stat().',
      book: { ref: 'book:ch06.md', pages: '247–310' },
      origin: { kind: 'imported', site: 'https://learn.example/ch06/' },
      sections: [
        {
          file: '01-groups.md',
          title: 'Block groups',
          description: null,
          pages: '253–257',
          status: 'reviewed',
          objectives: ['Explain block groups.'],
          sources: [
            {
              id: 'ext4',
              short: 'ext4 docs',
              title: 'ext4 layout',
              url: 'https://docs.example/ext4',
              by: null,
              usedFor: null,
            },
          ],
        },
      ],
    })
    expect(existsSync(join(guidesDir, 'ch06-guide', '01-groups.md'))).toBe(true)

    const hits = search(db, 'inode table', { roles: ['guide'] })
    expect(hits.map((h) => h.ref)).toContain('ch06-guide:01-groups.md#L1-3')

    await expect(
      addGuide(db, { notebookId: 'default', id: 'ch06-guide', folder: prepared, guidesDir }),
    ).rejects.toThrow(/--replace/)
    await writeFile(join(prepared, '01-groups.md'), '# Groups\n\nRewritten about superblocks.\n')
    const again = await addGuide(db, {
      notebookId: 'default',
      id: 'ch06-guide',
      folder: prepared,
      guidesDir,
      replace: true,
    })
    expect(again.replaced).toBe(true)
    expect(search(db, 'superblocks', { roles: ['guide'] })).toHaveLength(1)

    await deleteSource(db, 'ch06-guide', {
      uploadsDir: join(guidesDir, '..', 'uploads'),
      guidesDir,
      booksDir: join(guidesDir, '..', 'books'),
    })
    expect(existsSync(join(guidesDir, 'ch06-guide'))).toBe(false)
  })

  it('writes nothing when a ref, a link, a listed section or an explorer does not resolve', async () => {
    const { db, prepared, guidesDir } = await setup()
    await writeFile(join(prepared, 'guide.yaml'), META.replace('01-groups.md', '07-absent.md'))
    await writeFile(
      join(prepared, '01-groups.md'),
      '# Groups\n\n[p. 999](book:ch06.md#L40-50) and [missing](02-missing.md) and [gone](book:nope.md).\n\n::explorer{name=nope}\n',
    )
    const error = await addGuide(db, {
      notebookId: 'default',
      id: 'ch06-guide',
      folder: prepared,
      guidesDir,
    }).catch((err: unknown) => (err instanceof Error ? err.message : String(err)))
    expect(error).toMatch(/02-missing\.md, which isn't in the guide/)
    expect(error).toMatch(/book:ch06\.md#L40-50: line range ends past the end of the file/)
    expect(error).toMatch(/book:nope\.md/)
    expect(error).toMatch(/section 07-absent\.md isn't in the guide/)
    expect(error).toMatch(/01-groups\.md:5: no explorer is named nope/)
    expect(getSource(db, 'ch06-guide')).toBeNull()
    expect(existsSync(join(guidesDir, 'ch06-guide'))).toBe(false)
  })

  it('will not turn another kind of source into a guide', async () => {
    const { db, prepared, guidesDir } = await setup()
    await writeFile(join(prepared, '01.md'), '# One\n')
    await writeFile(join(prepared, 'guide.yaml'), META.replace('01-groups.md', '01.md'))
    await expect(
      addGuide(db, {
        notebookId: 'default',
        id: 'book',
        folder: prepared,
        guidesDir,
        replace: true,
      }),
    ).rejects.toThrow(/isn't a guide/)
  })
})

describe('parseGuideMeta', () => {
  it('needs a title and at least one Markdown section, and says what is wrong', () => {
    expect(() => parseGuideMeta('title: x\nsections: []')).toThrow(/guide\.yaml: sections/)
    expect(() => parseGuideMeta('sections:\n  - { file: a.md, title: A }')).toThrow(
      /guide\.yaml: title/,
    )
    expect(() => parseGuideMeta('title: x\nsections:\n  - { file: a.txt, title: A }')).toThrow(
      /\.md file/,
    )
    expect(() => parseGuideMeta('title: [')).toThrow(/guide\.yaml/)
    expect(parseGuideMeta('title: x\nsections:\n  - { file: a.md, title: A }').sections[0]).toEqual(
      {
        file: 'a.md',
        title: 'A',
        status: 'draft',
        objectives: [],
        sources: [],
      },
    )
  })

  it('a guide without guide.yaml is refused', async () => {
    const { db, prepared, guidesDir } = await setup()
    await writeFile(join(prepared, '01.md'), '# One\n')
    await expect(
      addGuide(db, { notebookId: 'default', id: 'g', folder: prepared, guidesDir }),
    ).rejects.toThrow(/needs a guide\.yaml/)
  })
})
