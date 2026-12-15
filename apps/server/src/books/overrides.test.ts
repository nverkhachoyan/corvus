import { existsSync } from 'node:fs'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tempDir } from '@corvus/testing/server'
import { describe, expect, it } from 'vitest'
import { deleteSource, getSource, loadSource } from '../registry.ts'
import { openMemoryDb } from '../store/db.ts'
import { addBook } from './add.ts'
import { addAsides, listAsides, parseAsideFile } from './asides.ts'
import { CHAPTER, NOVEL, transcriptionFolder } from './books.fixtures.ts'
import { listBookFlags, listOverrides } from './flags.ts'
import { bookBlocks, readBook } from './meta.ts'
import { overrideBlock, splitBookChapter, undoOverride } from './overrides.ts'
import { fileBlocks } from './split.ts'

describe('overrideBlock', () => {
  async function setup() {
    const db = openMemoryDb()
    const folder = await transcriptionFolder()
    await mkdir(join(folder, 'flags'))
    await writeFile(join(folder, 'flags', 'page-002.png'), Buffer.from([0x89, 9]))
    const flags = [
      {
        id: 'f1',
        chapter: '06',
        page: 2,
        pdf_page: 2,
        kind: 'hyphen',
        reason: 'r',
        block: '',
        line: 27,
        image: 'flags/page-002.png',
      },
    ]
    await writeFile(join(folder, 'flags.json'), JSON.stringify({ version: 1, flags }))
    const booksDir = join(await tempDir('corvus-book-'), 'books')
    const base = { id: 'bk', notebookId: 'default', folder, chapter: '06', booksDir }
    await addBook(db, { ...base, title: 'Book', author: 'Author' })
    const platter = [...(await bookBlocks(await loadSource(db, 'bk'))).values()].find(
      (b) => b.id === listBookFlags(db, 'bk')[0]?.blockId,
    )
    if (!platter) throw new Error('no flagged block')
    await addAsides(db, 'bk', parseAsideFile(`- block: ${platter.id}\n  title: A\n  body: B.`))
    return { db, folder, booksDir, base, platter }
  }

  it('rewrites the block in place: same id, flags fixed, asides still current', async () => {
    const { db, booksDir, platter } = await setup()
    await overrideBlock(db, {
      bookId: 'bk',
      blockId: platter.id,
      text: 'A platter is a rigid disk.',
      booksDir,
    })
    const source = await loadSource(db, 'bk')
    expect(await source.read('ch06/01-disks.md')).toContain(
      `<!-- b:${platter.id.slice(1)} -->\nA platter is a rigid disk.\n`,
    )
    expect(await readFile(join(booksDir, 'bk', 'original', '06-filesystems.md'), 'utf8')).toBe(
      CHAPTER.replace('A platter is a disk.', 'A platter is a rigid disk.'),
    )
    expect(existsSync(join(booksDir, 'bk', 'assets', 'ch06', 'figure-6-1.png'))).toBe(true)
    expect(existsSync(join(booksDir, 'bk', 'flags', 'ch06', 'page-002.png'))).toBe(true)
    expect(listBookFlags(db, 'bk').map((f) => f.status)).toEqual(['fixed'])
    expect((await listAsides(db, 'bk')).map((a) => a.stale)).toEqual([false])
    expect(listOverrides(db, 'bk').map((o) => [o.oldText, o.newText])).toEqual([
      ['A platter is a disk.', 'A platter is a rigid disk.'],
    ])
    await expect(
      overrideBlock(db, {
        bookId: 'bk',
        blockId: platter.id,
        text: 'A platter is a rigid disk.',
        booksDir,
      }),
    ).rejects.toThrow(/same as the text/)
    await expect(
      overrideBlock(db, { bookId: 'bk', blockId: platter.id, text: '<!-- b:abcdef -->', booksDir }),
    ).rejects.toThrow(/block marker/)
  })

  it('lets a fix finish before the book is deleted, and leaves no folder behind', async () => {
    const { db, booksDir, platter } = await setup()
    const fixing = overrideBlock(db, {
      bookId: 'bk',
      blockId: platter.id,
      text: 'A platter is a rigid disk.',
      booksDir,
    })
    const deleting = deleteSource(db, 'bk', { uploadsDir: '', booksDir })
    const [fixed, deleted] = await Promise.allSettled([fixing, deleting])
    expect(fixed).toMatchObject({ status: 'fulfilled' })
    expect(deleted).toEqual({ status: 'fulfilled', value: true })
    expect(getSource(db, 'bk')).toBeNull()
    expect(existsSync(join(booksDir, 'bk'))).toBe(false)
  })

  it("refuses a fix that waited for the book's deletion", async () => {
    const { db, booksDir, platter } = await setup()
    const deleting = deleteSource(db, 'bk', { uploadsDir: '', booksDir })
    const fixing = overrideBlock(db, {
      bookId: 'bk',
      blockId: platter.id,
      text: 'A platter is a rigid disk.',
      booksDir,
    })
    const [deleted, fixed] = await Promise.allSettled([deleting, fixing])
    expect(deleted).toEqual({ status: 'fulfilled', value: true })
    expect(fixed).toMatchObject({ status: 'rejected', reason: { message: 'Unknown book: bk' } })
    expect(existsSync(join(booksDir, 'bk'))).toBe(false)
  })

  it('keeps both fixes when two blocks of a chapter are fixed at once', async () => {
    const { db, booksDir, platter } = await setup()
    const section = await (await loadSource(db, 'bk')).read('ch06/01-disks.md')
    const next = fileBlocks(section).find((b) => b.block.text.startsWith('Still disks'))
    if (!next) throw new Error('no second block')
    await Promise.all([
      overrideBlock(db, {
        bookId: 'bk',
        blockId: platter.id,
        text: 'A platter is a rigid disk.',
        booksDir,
      }),
      overrideBlock(db, {
        bookId: 'bk',
        blockId: next.id,
        text: 'Still disks, overleaf.',
        booksDir,
      }),
    ])
    const original = await readFile(join(booksDir, 'bk', 'original', '06-filesystems.md'), 'utf8')
    expect(original).toContain('A platter is a rigid disk.')
    expect(original).toContain('Still disks, overleaf.')
    expect(
      listOverrides(db, 'bk')
        .map((o) => o.newText)
        .sort(),
    ).toEqual(['A platter is a rigid disk.', 'Still disks, overleaf.'])
  })

  it('folds a second fix into the first and replays it on re-extraction', async () => {
    const { db, booksDir, base, platter } = await setup()
    await overrideBlock(db, {
      bookId: 'bk',
      blockId: platter.id,
      text: 'A platter is a rigid disk.',
      booksDir,
    })
    await overrideBlock(db, {
      bookId: 'bk',
      blockId: platter.id,
      text: 'A platter is a hard disk.',
      booksDir,
    })
    expect(listOverrides(db, 'bk').map((o) => [o.oldText, o.newText])).toEqual([
      ['A platter is a disk.', 'A platter is a hard disk.'],
    ])
    const result = await addBook(db, { ...base, replace: true })
    expect(result.overrides).toEqual({ applied: 1, missed: 0 })
    expect(result.flags).toEqual({ open: 0, settled: 0 })
    const after = await bookBlocks(await loadSource(db, 'bk'))
    expect(after.has(platter.id)).toBe(true)
    expect(await (await loadSource(db, 'bk')).read('ch06/01-disks.md')).toContain(
      'A platter is a hard disk.',
    )
    expect((await listAsides(db, 'bk')).map((a) => a.stale)).toEqual([false])
  })

  it('joins a block into the one above, across a page break, under the upper id', async () => {
    const { db, booksDir, base } = await setup()
    const source = await loadSource(db, 'bk')
    const blocks = fileBlocks(await source.read('ch06/01-disks.md'))
    const lower = blocks.find((b) => b.block.text.startsWith('Still disks'))
    const upper = blocks.filter((b) => b.block.text.startsWith('Files play a role.'))[1]
    if (!lower || !upper) throw new Error('no blocks')
    await addAsides(db, 'bk', parseAsideFile(`- block: ${lower.id}\n  title: L\n  body: B.`))

    const result = await overrideBlock(db, {
      bookId: 'bk',
      blockId: lower.id,
      text: 'Files play a role. Still disks, on the next page.',
      booksDir,
      joinAbove: true,
    })
    expect(result.blockIds).toEqual([upper.id])
    const page249 =
      '<a id="book-page-249"></a>\n<!-- source: ch06.pdf | chapter-pdf-page: 3 | book-page: 249 -->'
    const expected = CHAPTER.replace(
      `Files play a role.\n\n${page249}\n\nStill disks, on the next page.`,
      `Files play a role. Still disks, on the next page.\n\n${page249}`,
    )
    expect(expected).not.toBe(CHAPTER)
    expect(await readFile(join(booksDir, 'bk', 'original', '06-filesystems.md'), 'utf8')).toBe(
      expected,
    )
    const after = await bookBlocks(await loadSource(db, 'bk'))
    expect(after.has(lower.id)).toBe(false)
    expect(after.has(upper.id)).toBe(true)
    expect(await (await loadSource(db, 'bk')).read('ch06/01-disks.md')).toContain(
      `<!-- b:${upper.id.slice(1)} -->\nFiles play a role. Still disks, on the next page.\n`,
    )
    const asides = await listAsides(db, 'bk')
    expect(asides.map((a) => [a.title, a.block, a.stale])).toEqual([
      ['A', expect.any(String), false],
      ['L', upper.id, false],
    ])

    const again = await addBook(db, { ...base, replace: true })
    expect(again.overrides).toEqual({ applied: 1, missed: 0 })
    expect(await (await loadSource(db, 'bk')).read('ch06/01-disks.md')).toContain(
      `<!-- b:${upper.id.slice(1)} -->\nFiles play a role. Still disks, on the next page.\n`,
    )
  })

  it('undoes a fix: the extracted text comes back and its flags open again', async () => {
    const { db, booksDir, platter } = await setup()
    await overrideBlock(db, {
      bookId: 'bk',
      blockId: platter.id,
      text: 'A platter is a rigid disk.',
      booksDir,
    })
    const [fix] = listOverrides(db, 'bk')
    if (!fix) throw new Error('no fix')
    expect(await undoOverride(db, { bookId: 'bk', overrideId: fix.id, booksDir })).toEqual({
      blockIds: [platter.id],
    })
    expect(await readFile(join(booksDir, 'bk', 'original', '06-filesystems.md'), 'utf8')).toBe(
      CHAPTER,
    )
    expect(listOverrides(db, 'bk')).toEqual([])
    expect(listBookFlags(db, 'bk').map((f) => [f.status, f.blockId])).toEqual([
      ['open', platter.id],
    ])
    expect((await listAsides(db, 'bk')).map((a) => a.stale)).toEqual([false])
    await expect(undoOverride(db, { bookId: 'bk', overrideId: fix.id, booksDir })).rejects.toThrow(
      /No fix/,
    )
  })

  it('undoes a join: both blocks come back, the upper one with its id', async () => {
    const { db, booksDir } = await setup()
    const source = await loadSource(db, 'bk')
    const blocks = fileBlocks(await source.read('ch06/01-disks.md'))
    const lower = blocks.find((b) => b.block.text.startsWith('Still disks'))
    const upper = blocks.filter((b) => b.block.text.startsWith('Files play a role.'))[1]
    if (!lower || !upper) throw new Error('no blocks')
    await overrideBlock(db, {
      bookId: 'bk',
      blockId: lower.id,
      text: 'Files play a role. Still disks, on the next page.',
      booksDir,
      joinAbove: true,
    })
    const [fix] = listOverrides(db, 'bk')
    if (!fix) throw new Error('no fix')
    await undoOverride(db, { bookId: 'bk', overrideId: fix.id, booksDir })
    expect(await readFile(join(booksDir, 'bk', 'original', '06-filesystems.md'), 'utf8')).toBe(
      CHAPTER,
    )
    const file = await (await loadSource(db, 'bk')).read('ch06/01-disks.md')
    expect(file).toContain(`<!-- b:${upper.id.slice(1)} -->\nFiles play a role.\n`)
    expect(file).toContain('Still disks, on the next page.')
  })

  it('refuses to join a block with no block above it, or into a heading', async () => {
    const { db, booksDir } = await setup()
    const source = await loadSource(db, 'bk')
    const underHeading = fileBlocks(await source.read('ch06/02-structure.md')).find((b) =>
      b.block.text.startsWith('See [Disks]'),
    )
    if (!underHeading) throw new Error('no block')
    await expect(
      overrideBlock(db, {
        bookId: 'bk',
        blockId: underHeading.id,
        text: 'x',
        booksDir,
        joinAbove: true,
      }),
    ).rejects.toThrow(/heading|no block above/)
  })
})

describe('splitBookChapter', () => {
  it('splits an existing book chapter, preserves block ids and asides, survives block fixes, and can reset', async () => {
    const db = openMemoryDb()
    const folder = await tempDir('corvus-novel-')
    await mkdir(join(folder, 'chapters'))
    await writeFile(join(folder, 'chapters', '01-chapter-i.md'), NOVEL)
    const booksDir = join(await tempDir('corvus-book-'), 'books')
    await addBook(db, {
      id: 'kafka',
      notebookId: 'default',
      folder,
      chapter: '01',
      title: 'Metamorphosis',
      author: 'Franz Kafka',
      booksDir,
    })

    const beforeBlocks = [...(await bookBlocks(await loadSource(db, 'kafka'))).values()].filter(
      (b) => b.file !== 'ch01/00-front.md',
    )
    expect(beforeBlocks).toHaveLength(5)
    const knockBlock = beforeBlocks[2]
    const clerkBlock = beforeBlocks[4]
    if (!knockBlock || !clerkBlock) throw new Error('missing blocks')

    await addAsides(
      db,
      'kafka',
      parseAsideFile(`- block: ${knockBlock.id}\n  title: Door\n  body: Turning point.`),
    )

    const splitResult = await splitBookChapter(db, {
      bookId: 'kafka',
      chapter: '01',
      booksDir,
      splits: [
        { block: beforeBlocks[0]?.id ?? '', title: 'Awakening' },
        { block: knockBlock.id, title: 'At the door' },
        { block: clerkBlock.id, title: 'The clerk arrives' },
      ],
    })
    expect(splitResult.chapter).toBe('ch01')
    expect(splitResult.sections.map((s) => [s.file, s.title, s.generated])).toEqual([
      ['ch01/01-awakening.md', 'Awakening', true],
      ['ch01/02-at-the-door.md', 'At the door', true],
      ['ch01/03-the-clerk-arrives.md', 'The clerk arrives', true],
    ])

    const afterBlocks = await bookBlocks(await loadSource(db, 'kafka'))
    for (const b of beforeBlocks) {
      expect(afterBlocks.get(b.id)).toBeDefined()
    }
    const asides = await listAsides(db, 'kafka')
    expect(asides.map((a) => [a.block, a.file, a.stale, a.missing])).toEqual([
      [knockBlock.id, 'ch01/02-at-the-door.md', false, false],
    ])

    await overrideBlock(db, {
      bookId: 'kafka',
      blockId: knockBlock.id,
      text: 'A gentle knock sounded at the door.',
      booksDir,
    })
    const afterFix = await readBook(await loadSource(db, 'kafka'))
    expect(afterFix.chapters[0]?.sections.map((s) => [s.slug, s.title, s.generated])).toEqual([
      ['awakening', 'Awakening', true],
      ['at-the-door', 'At the door', true],
      ['the-clerk-arrives', 'The clerk arrives', true],
    ])
    expect(afterFix.chapters[0]?.sections[1]?.block).toBe(knockBlock.id)

    const resetResult = await splitBookChapter(db, {
      bookId: 'kafka',
      chapter: 'ch01',
      booksDir,
      splits: [],
    })
    expect(resetResult.sections.map((s) => [s.slug, s.title, s.generated])).toEqual([
      ['chapter-i', 'Chapter I', undefined],
    ])
    const afterReset = await bookBlocks(await loadSource(db, 'kafka'))
    expect(afterReset.get(knockBlock.id)?.file).toBe('ch01/01-chapter-i.md')
  })
})
