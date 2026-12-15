import { existsSync } from 'node:fs'
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tempDir } from '@corvus/testing/server'
import { describe, expect, it } from 'vitest'
import { search } from '../index/search.ts'
import { deleteSource, getSource, loadSource } from '../registry.ts'
import { openMemoryDb } from '../store/db.ts'
import { addBook, addBookChapters } from './add.ts'
import { addAsides, listAsides, parseAsideFile } from './asides.ts'
import { CHAPTER, transcriptionFolder } from './books.fixtures.ts'
import { listBookFlags, listEdits, saveEdits, saveOverride, setFlagStatus } from './flags.ts'
import { BOOK_META_FILE, bookBlocks, readBook } from './meta.ts'
import { pageSpan, splicePages } from './patch.ts'
import { splitChapter } from './split.ts'

describe('addBook', () => {
  it('writes, registers and indexes a book, and removing it deletes its folder', async () => {
    const db = openMemoryDb()
    const folder = await transcriptionFolder()
    const booksDir = join(await tempDir('corvus-book-'), 'books')
    const result = await addBook(db, {
      id: 'sysprog-book',
      notebookId: 'default',
      folder,
      chapter: '06',
      title: 'System Programming in Linux',
      author: 'Stewart N. Weiss',
      booksDir,
    })
    expect(result).toMatchObject({ chapter: 'ch06', sections: 2, figures: 1 })
    expect(getSource(db, 'sysprog-book')?.kind).toBe('book')

    const root = join(booksDir, 'sysprog-book')
    expect(await readFile(join(root, 'original', '06-filesystems.md'), 'utf8')).toBe(CHAPTER)
    expect(existsSync(join(root, 'assets', 'ch06', 'figure-6-1.png'))).toBe(true)

    const book = await readBook(await loadSource(db, 'sysprog-book'))
    expect(book).toMatchObject({
      id: 'sysprog-book',
      title: 'System Programming in Linux',
      author: 'Stewart N. Weiss',
      chapters: [
        {
          id: 'ch06',
          title: 'Chapter 6: Filesystems',
          pages: '247–250',
          front: 'ch06/00-front.md',
          sections: [
            { file: 'ch06/01-disks.md', slug: 'disks', title: 'Disks', pages: '248–249' },
            { file: 'ch06/02-structure.md', slug: 'structure', title: 'Structure' },
          ],
        },
      ],
    })

    const paths = (await (await loadSource(db, 'sysprog-book')).list()).map((e) => e.path)
    expect(paths).toEqual(['ch06/00-front.md', 'ch06/01-disks.md', 'ch06/02-structure.md'])
    const hits = search(db, 'platter', { roles: ['reference'] })
    expect(hits.map((h) => h.ref.split('#')[0])).toEqual(['sysprog-book:ch06/01-disks.md'])

    await expect(
      addBook(db, { id: 'sysprog-book', notebookId: 'default', folder, chapter: '06', booksDir }),
    ).rejects.toThrow(/already has ch06 \(use --replace/)

    await deleteSource(db, 'sysprog-book', { uploadsDir: '', booksDir })
    expect(existsSync(root)).toBe(false)
  })

  it('needs a title, a two-digit chapter and a chapter that exists', async () => {
    const db = openMemoryDb()
    const folder = await transcriptionFolder()
    const booksDir = join(await tempDir('corvus-book-'), 'books')
    const base = { id: 'b', notebookId: 'default', folder, booksDir }
    await expect(addBook(db, { ...base, chapter: '06' })).rejects.toThrow(/--title/)
    await expect(addBook(db, { ...base, chapter: '6', title: 't', author: 'a' })).rejects.toThrow(
      /two digits/,
    )
    await expect(addBook(db, { ...base, chapter: '07', title: 't', author: 'a' })).rejects.toThrow(
      /No chapter 07/,
    )
    const nope = join(folder, 'nope')
    await expect(addBook(db, { ...base, folder: nope, chapter: '06' })).rejects.toThrow(
      `No transcription folder at ${nope} (expected ${join(nope, 'chapters')}/NN-*.md)`,
    )
    expect(existsSync(booksDir)).toBe(false)
  })
})

describe('addBook for a chapter with no sections', () => {
  it('writes one section titled by the chapter, heading at its first block', async () => {
    const db = openMemoryDb()
    const novel = '# Chapter I\n\nOne morning, Gregor woke.\n\nHe lay on his back.\n'
    const folder = await tempDir('corvus-book-')
    await mkdir(join(folder, 'chapters'))
    await writeFile(join(folder, 'chapters', '01-chapter-i.md'), novel)
    const booksDir = join(await tempDir('corvus-book-'), 'books')
    const base = { id: 'kafka', notebookId: 'default', folder, chapter: '01', booksDir }
    await addBook(db, { ...base, title: 'The Metamorphosis', author: 'Franz Kafka' })
    const meta = await readFile(join(booksDir, 'kafka', 'book.yaml'), 'utf8')
    expect(meta).toContain('file: ch01/01-chapter-i.md')
    expect(meta).toContain('title: Chapter I')
    const blocks = [...(await bookBlocks(await loadSource(db, 'kafka'))).values()]
    const section = await readFile(join(booksDir, 'kafka', 'ch01', '01-chapter-i.md'), 'utf8')
    expect(section).toContain('One morning, Gregor woke.')
    const first = blocks.find((b) => b.file === 'ch01/01-chapter-i.md')
    expect(first?.heads).toBe('section')
    expect(section.startsWith(`<!-- b:${first?.id.slice(1)} -->\nOne morning`)).toBe(true)
    await writeFile(join(folder, 'chapters', '01-chapter-i.md'), '# Chapter I\n')
    await expect(addBook(db, { ...base, replace: true })).rejects.toThrow(
      /has no text after its title and contents/,
    )
  })
})

describe('addBook --replace', () => {
  const EDITED = CHAPTER.replace('A platter is a disk.', 'A platter is a rigid disk.')
    .replace('Still disks, on the next page.', 'Still disks, on the next page.\n\nA new paragraph.')
    .replace('See [Disks](#disks).\n\n', '')
    .replace('Files play a role.\n\n<a id="book-page-249">', '<a id="book-page-249">')

  async function addTwice(second: string) {
    const db = openMemoryDb()
    const folder = await transcriptionFolder()
    const booksDir = join(await tempDir('corvus-book-'), 'books')
    const base = { id: 'bk', notebookId: 'default', folder, chapter: '06', booksDir }
    await addBook(db, { ...base, title: 'Book', author: 'Author' })
    const before = await bookBlocks(await loadSource(db, 'bk'))
    await writeFile(join(folder, 'chapters', '06-filesystems.md'), second)
    const result = await addBook(db, { ...base, replace: true })
    const after = await bookBlocks(await loadSource(db, 'bk'))
    const byText = (blocks: typeof before, file: string) =>
      [...blocks.values()].filter((b) => b.file === file).map((b) => b.id)
    return { db, booksDir, before, after, result, byText }
  }

  it('keeps ids for unchanged and edited blocks and gives inserted ones new ids', async () => {
    const { before, after, result, byText } = await addTwice(EDITED)
    expect(result).toMatchObject({ replaced: true, sections: 2 })
    const oldDisks = byText(before, 'ch06/01-disks.md')
    const newDisks = byText(after, 'ch06/01-disks.md')
    expect(newDisks.slice(0, 7)).toEqual(oldDisks.slice(0, 7))
    expect(newDisks).toContain(oldDisks[8])
    expect(newDisks).not.toContain(oldDisks[7])
    const inserted = newDisks.at(-1) ?? ''
    expect(before.has(inserted)).toBe(false)
    const edited = oldDisks[3] ?? ''
    expect(after.get(edited)?.hash).not.toBe(before.get(edited)?.hash)
    expect(result.kept).toBe(result.oldBlocks - 2)
  })

  it('gives a block moved to another section a new id', async () => {
    const { before, after, byText } = await addTwice(
      CHAPTER.replace('Still disks, on the next page.\n\n', '').replace(
        'See [Disks](#disks).',
        'See [Disks](#disks).\n\nStill disks, on the next page.',
      ),
    )
    const oldId = byText(before, 'ch06/01-disks.md').at(-1) ?? ''
    expect(after.has(oldId)).toBe(false)
    expect(byText(after, 'ch06/02-structure.md')).toHaveLength(
      byText(before, 'ch06/02-structure.md').length + 1,
    )
  })

  it('marks asides stale only where their passage changed', async () => {
    const db = openMemoryDb()
    const folder = await transcriptionFolder()
    const booksDir = join(await tempDir('corvus-book-'), 'books')
    const base = { id: 'bk', notebookId: 'default', folder, chapter: '06', booksDir }
    await addBook(db, { ...base, title: 'Book', author: 'Author' })
    const blocks = [...(await bookBlocks(await loadSource(db, 'bk'))).values()]
    const platter = blocks.find((b) => b.file === 'ch06/01-disks.md' && b.kind === 'other')
    const groups = blocks.filter((b) => b.file === 'ch06/02-structure.md').at(-1)
    const still = blocks.filter((b) => b.file === 'ch06/01-disks.md').at(-1)
    const entries = parseAsideFile(
      [platter, groups, still]
        .map((b, i) => `- block: ${b?.id}\n  title: A${i}\n  body: Note ${i}.`)
        .join('\n'),
    )
    await addAsides(db, 'bk', entries)

    await writeFile(
      join(folder, 'chapters', '06-filesystems.md'),
      CHAPTER.replace('Files play a role.', 'Files play a big role.').replace(
        'Still disks, on the next page.\n\n',
        '',
      ),
    )
    await addBook(db, { ...base, replace: true })
    const asides = await listAsides(db, 'bk')
    expect(asides.map((a) => [a.title, a.stale, a.missing, a.file])).toEqual([
      ['A0', true, false, 'ch06/01-disks.md'],
      ['A1', false, false, 'ch06/02-structure.md'],
      ['A2', true, true, 'ch06/01-disks.md'],
    ])
  })

  it('adds another chapter to the book and keeps the first', async () => {
    const db = openMemoryDb()
    const folder = await transcriptionFolder()
    await writeFile(
      join(folder, 'chapters', '07-dirs.md'),
      '# Chapter 7: Dirs\n\n## Trees\n\nRoots.\n',
    )
    const booksDir = join(await tempDir('corvus-book-'), 'books')
    const base = { id: 'bk', notebookId: 'default', folder, booksDir }
    await addBook(db, { ...base, chapter: '06', title: 'Book', author: 'Author' })
    const kept = join(booksDir, 'bk', 'ch06', '01-disks.md')
    const before = await readFile(kept, 'utf8')
    await writeFile(kept, `${before}\n<!-- sentinel -->\n`)
    const result = await addBook(db, { ...base, chapter: '07' })
    expect(result.replaced).toBe(false)
    expect(result.index).toMatchObject({ added: 1, unchanged: 1, removed: 0 })
    const book = await readBook(await loadSource(db, 'bk'))
    expect(book.chapters.map((c) => c.id)).toEqual(['ch06', 'ch07'])
    expect(await readFile(kept, 'utf8')).toContain('<!-- sentinel -->')
    expect(existsSync(join(booksDir, 'bk', 'assets', 'ch06', 'figure-6-1.png'))).toBe(true)
    expect(existsSync(join(booksDir, 'bk', 'original', '06-filesystems.md'))).toBe(true)
  })

  it('keeps both chapters when two are added to a book at once', async () => {
    const db = openMemoryDb()
    const folder = await transcriptionFolder()
    await writeFile(
      join(folder, 'chapters', '07-dirs.md'),
      '# Chapter 7: Dirs\n\n## Trees\n\nRoots.\n',
    )
    await writeFile(
      join(folder, 'chapters', '08-links.md'),
      '# Chapter 8: Links\n\n## Hard\n\nInodes.\n',
    )
    const booksDir = join(await tempDir('corvus-book-'), 'books')
    const base = { id: 'bk', notebookId: 'default', folder, booksDir }
    await addBook(db, { ...base, chapter: '06', title: 'Book', author: 'Author' })
    await Promise.all([
      addBook(db, { ...base, chapter: '07' }),
      addBook(db, { ...base, chapter: '08' }),
    ])
    const book = await readBook(await loadSource(db, 'bk'))
    expect(book.chapters.map((c) => c.id)).toEqual(['ch06', 'ch07', 'ch08'])
    const paths = (await (await loadSource(db, 'bk')).list()).map((e) => e.path)
    expect(paths).toContain('ch07/01-trees.md')
    expect(paths).toContain('ch08/01-hard.md')
  })

  it('lets a chapter add finish before the book is deleted, and the id can be added again', async () => {
    const db = openMemoryDb()
    const folder = await transcriptionFolder()
    await writeFile(
      join(folder, 'chapters', '07-dirs.md'),
      '# Chapter 7: Dirs\n\n## Trees\n\nRoots.\n',
    )
    const booksDir = join(await tempDir('corvus-book-'), 'books')
    const base = { id: 'bk', notebookId: 'default', folder, booksDir }
    await addBook(db, { ...base, chapter: '06', title: 'Book', author: 'Author' })
    const adding = addBook(db, { ...base, chapter: '07' })
    const deleting = deleteSource(db, 'bk', { uploadsDir: '', booksDir })
    const [added, deleted] = await Promise.allSettled([adding, deleting])
    expect(added).toMatchObject({ status: 'fulfilled', value: { chapter: 'ch07' } })
    expect(deleted).toEqual({ status: 'fulfilled', value: true })
    expect(existsSync(join(booksDir, 'bk'))).toBe(false)
    await addBook(db, { ...base, chapter: '06', title: 'Book', author: 'Author' })
    expect((await readBook(await loadSource(db, 'bk'))).chapters.map((c) => c.id)).toEqual(['ch06'])
  })

  it('adds a new book over a folder a failed removal left behind', async () => {
    const db = openMemoryDb()
    const folder = await transcriptionFolder()
    const booksDir = join(await tempDir('corvus-book-'), 'books')
    await mkdir(join(booksDir, 'bk', 'ch06'), { recursive: true })
    await writeFile(join(booksDir, 'bk', 'ch06', '09-stale.md'), 'Left behind.\n')
    const base = { id: 'bk', notebookId: 'default', folder, booksDir }
    await addBook(db, { ...base, chapter: '06', title: 'Book', author: 'Author' })
    expect(existsSync(join(booksDir, 'bk', 'ch06', '09-stale.md'))).toBe(false)
    expect((await readBook(await loadSource(db, 'bk'))).chapters.map((c) => c.id)).toEqual(['ch06'])
    expect((await readdir(booksDir)).filter((n) => n.startsWith('.'))).toEqual([])
  })

  it('allows an empty author', async () => {
    const db = openMemoryDb()
    const folder = await transcriptionFolder()
    const booksDir = join(await tempDir('corvus-book-'), 'books')
    await addBook(db, {
      id: 'bk',
      notebookId: 'default',
      folder,
      chapter: '06',
      title: 'Book',
      author: '',
      booksDir,
    })
    expect((await readBook(await loadSource(db, 'bk'))).author).toBe('')
  })
})

describe('addBook with repeated section headings', () => {
  const REPEATED = [
    '# Sorting',
    '',
    '<a id="book-page-1"></a>',
    '',
    '## Quicksort',
    '',
    'Pick a pivot.',
    '',
    'Partition around it.',
    '',
    '## Heaps',
    '',
    'A heap is a tree.',
    '',
    '## Quicksort',
    '',
    'Quicksort in practice.',
    '',
    'Median of three.',
    '',
  ].join('\n')

  async function addRepeated() {
    const db = openMemoryDb()
    const folder = await transcriptionFolder(REPEATED)
    const booksDir = join(await tempDir('corvus-book-'), 'books')
    const base = { id: 'algo', notebookId: 'default', folder, chapter: '06', booksDir }
    await addBook(db, { ...base, title: 'Algorithms', author: '' })
    return { db, base }
  }

  const idsByFile = (blocks: Awaited<ReturnType<typeof bookBlocks>>) => {
    const out = new Map<string, string[]>()
    for (const b of blocks.values()) out.set(b.file, [...(out.get(b.file) ?? []), b.id])
    return out
  }

  it('gives each repeated heading its own slug and file', async () => {
    const { db } = await addRepeated()
    const book = await readBook(await loadSource(db, 'algo'))
    expect(book.chapters[0]?.sections.map((s) => [s.slug, s.file])).toEqual([
      ['quicksort', 'ch06/01-quicksort.md'],
      ['heaps', 'ch06/02-heaps.md'],
      ['quicksort-2', 'ch06/03-quicksort-2.md'],
    ])
  })

  it("keeps both sections' block ids on --replace of a book whose slugs were saved repeated", async () => {
    const { db, base } = await addRepeated()
    const source = await loadSource(db, 'algo')
    const meta = await source.read(BOOK_META_FILE)
    expect(meta).toContain('slug: quicksort-2')
    await writeFile(
      join(getSource(db, 'algo')?.rootPath ?? '', BOOK_META_FILE),
      meta.replace('slug: quicksort-2', 'slug: quicksort'),
    )
    const before = idsByFile(await bookBlocks(await loadSource(db, 'algo')))
    const result = await addBook(db, { ...base, replace: true })
    const after = idsByFile(await bookBlocks(await loadSource(db, 'algo')))
    expect(after.get('ch06/01-quicksort.md')).toEqual(before.get('ch06/01-quicksort.md'))
    expect(after.get('ch06/03-quicksort-2.md')).toEqual(before.get('ch06/03-quicksort-2.md'))
    expect(result.kept).toBe(result.oldBlocks)
  })
})

describe('addBookChapters', () => {
  it('writes every chapter once and indexes the reading copy once', async () => {
    const db = openMemoryDb()
    const folder = await transcriptionFolder()
    await writeFile(
      join(folder, 'chapters', '07-dirs.md'),
      '# Chapter 7: Dirs\n\n## Trees\n\nRoots.\n',
    )
    const booksDir = join(await tempDir('corvus-book-'), 'books')
    const result = await addBookChapters(db, {
      id: 'bk',
      notebookId: 'default',
      folder,
      chapters: ['07', '06'],
      title: 'Book',
      booksDir,
    })
    expect(result.chapters).toEqual(['ch06', 'ch07'])
    const listed = (await (await loadSource(db, 'bk')).list()).map((entry) => entry.path)
    expect(result.index.added).toBe(listed.length - 1)
    expect(result.index.unchanged).toBe(0)
    expect(result.index.removed).toBe(0)
    expect((await readBook(await loadSource(db, 'bk'))).author).toBe('')
  })
})

describe('addBook from a PDF extraction', () => {
  const flag = (over: object) => ({
    id: 'f1',
    chapter: '06',
    page: 2,
    pdf_page: 2,
    kind: 'hyphen',
    reason: 'line-end hyphen',
    block: 'A platter is a disk.',
    line: 27,
    image: 'flags/page-002.png',
    ...over,
  })

  async function job(flags: object[]) {
    const folder = await transcriptionFolder()
    await mkdir(join(folder, 'flags'))
    await writeFile(join(folder, 'flags', 'page-002.png'), Buffer.from([0x89, 9]))
    await writeFile(join(folder, 'flags.json'), JSON.stringify({ version: 1, flags }))
    const pdfPath = join(folder, 'book.pdf')
    await writeFile(pdfPath, '%PDF-1.7\n')
    return { folder, pdf: { file: 'book.pdf', sha256: 'a'.repeat(64), path: pdfPath } }
  }

  it('keeps the PDF and its flags, each on its block, with the page image in the book', async () => {
    const db = openMemoryDb()
    const booksDir = join(await tempDir('corvus-book-'), 'books')
    const { folder, pdf } = await job([
      flag({}),
      flag({ id: 'f2', kind: 'no-text', block: '', line: null, reason: 'no text layer' }),
      flag({ id: 'f3', chapter: '07' }),
    ])
    const result = await addBook(db, {
      id: 'bk',
      notebookId: 'default',
      folder,
      chapter: '06',
      title: 'Book',
      author: 'Author',
      booksDir,
      pdf,
    })
    expect(result.flags).toEqual({ open: 2, settled: 0 })
    const root = join(booksDir, 'bk')
    expect(await readFile(join(root, 'original', 'book.pdf'), 'utf8')).toBe('%PDF-1.7\n')
    expect(existsSync(join(root, 'flags', 'ch06', 'page-002.png'))).toBe(true)
    const meta = await readFile(join(root, 'book.yaml'), 'utf8')
    expect(meta).toContain(`origin:\n  kind: pdf\n  file: book.pdf\n  sha256: ${'a'.repeat(64)}`)
    const paths = (await (await loadSource(db, 'bk')).list()).map((e) => e.path)
    expect(paths.some((p) => p.startsWith('flags/'))).toBe(false)

    const split = splitChapter('ch06', CHAPTER)
    const platter = split.sections
      .flatMap((p) => p.blocks)
      .find((b) => b.text.startsWith('A platter'))
    const flags = listBookFlags(db, 'bk')
    expect(flags.map((f) => [f.kind, f.blockId, f.pdfPage, f.image])).toEqual([
      ['hyphen', platter?.id, 2, 'flags/ch06/page-002.png'],
      ['no-text', null, 2, 'flags/ch06/page-002.png'],
    ])
  })

  it('keeps a flag settled through --replace while its block is unchanged', async () => {
    const db = openMemoryDb()
    const booksDir = join(await tempDir('corvus-book-'), 'books')
    const { folder, pdf } = await job([flag({}), flag({ id: 'f2', kind: 'table', line: 13 })])
    const base = { id: 'bk', notebookId: 'default', folder, chapter: '06', booksDir, pdf }
    await addBook(db, { ...base, title: 'Book', author: 'Author' })
    const [hyphen, table] = listBookFlags(db, 'bk')
    setFlagStatus(db, 'bk', hyphen?.id ?? '', 'accepted')
    setFlagStatus(db, 'bk', table?.id ?? '', 'accepted')
    const edited = CHAPTER.replace('In Chapter 1, we introduced files.', 'In Chapter 1, files.')
    await writeFile(join(folder, 'chapters', '06-filesystems.md'), edited)
    const result = await addBook(db, { ...base, replace: true })
    expect(result.flags).toEqual({ open: 1, settled: 1 })
    expect(listBookFlags(db, 'bk').map((f) => [f.kind, f.status])).toEqual([
      ['table', 'open'],
      ['hyphen', 'accepted'],
    ])
  })
})

describe('agent edits in addBook', () => {
  const extracted = CHAPTER.replaceAll('chapter-pdf-page', 'full-pdf-page')
  const span = pageSpan(extracted, 3)
  const oldText = span ? extracted.slice(span.start, span.end) : ''
  const edit = {
    chapter: 'ch06',
    pdfPage: 3,
    provider: 'claude-code',
    model: 'sonnet',
    status: 'accepted' as const,
    reason: null,
    oldText,
    newText: oldText.replace('Still disks, on the next page.', 'Still disks,\non the next page.'),
    at: '2026-12-01T00:00:00.000Z',
  }

  async function setup() {
    const db = openMemoryDb()
    const folder = await transcriptionFolder(splicePages(extracted, [edit]).text)
    const booksDir = join(await tempDir('corvus-book-'), 'books')
    const base = { id: 'bk', notebookId: 'default', folder, chapter: '06', booksDir }
    const refused = { ...edit, pdfPage: 4, status: 'refused' as const, reason: 'words changed' }
    await addBook(db, { ...base, title: 'Book', author: 'Author', edits: [edit, refused] })
    await writeFile(join(folder, 'chapters', '06-filesystems.md'), extracted)
    const original = () => readFile(join(booksDir, 'bk', 'original', '06-filesystems.md'), 'utf8')
    return { db, base, original }
  }

  it('keeps the edits and replays accepted ones on a re-extraction', async () => {
    const { db, base, original } = await setup()
    expect(listEdits(db, 'bk').map((e) => [e.pdfPage, e.status])).toEqual([
      [3, 'accepted'],
      [4, 'refused'],
    ])
    const result = await addBook(db, { ...base, replace: true })
    expect(result.agentEdits).toBe(1)
    expect(await original()).toContain('Still disks,\non the next page.')
  })

  it("doesn't replay an edit over a fix made on the extractor's text", async () => {
    const { db, base, original } = await setup()
    const fix = { bookId: 'bk', chapter: 'ch06', blockId: 'b0', pdfPage: 3 }
    saveOverride(db, {
      ...fix,
      oldText: 'Still disks, on the next page.',
      newText: 'Still disks, on the next page!',
    })
    const result = await addBook(db, { ...base, replace: true })
    expect(result.agentEdits).toBe(0)
    expect(result.overrides).toEqual({ applied: 1, missed: 0 })
    expect(await original()).toContain('Still disks, on the next page!')
  })

  it('replays an edit, then a fix made on its text', async () => {
    const { db, base, original } = await setup()
    const fix = { bookId: 'bk', chapter: 'ch06', blockId: 'b0', pdfPage: 3 }
    saveOverride(db, { ...fix, oldText: 'on the next page.', newText: 'on the next page!' })
    const result = await addBook(db, { ...base, replace: true })
    expect(result).toMatchObject({ agentEdits: 1, overrides: { applied: 1, missed: 0 } })
    expect(await original()).toContain('Still disks,\non the next page!')
  })

  it('saves an edit once, and a newer accepted edit of a page replaces the older', async () => {
    const { db } = await setup()
    saveEdits(db, 'bk', [edit])
    saveEdits(db, 'bk', [{ ...edit, newText: 'newer', at: '2026-12-02T00:00:00.000Z' }])
    expect(listEdits(db, 'bk').map((e) => [e.pdfPage, e.status, e.newText === 'newer'])).toEqual([
      [3, 'accepted', true],
      [4, 'refused', false],
    ])
    expect(listEdits(db, 'bk', 'ch07')).toEqual([])
  })
})
