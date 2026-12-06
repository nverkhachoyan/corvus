import { existsSync } from 'node:fs'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tempDir } from '@corvus/testing/server'
import { describe, expect, it } from 'vitest'
import { addAsides, listAsides, parseAsideFile } from './asides.ts'
import {
  listBookFlags,
  listEdits,
  listOverrides,
  saveEdits,
  saveOverride,
  setFlagStatus,
} from './book-flags.ts'
import {
  addBook,
  addBookChapters,
  alignBlocks,
  applyOverrides,
  assignBlockIds,
  bookBlocks,
  buildBook,
  fileBlocks,
  markBlocks,
  overrideBlock,
  pageSpan,
  readBook,
  scanBlocks,
  shiftFlags,
  slugify,
  splicePages,
  splitBookChapter,
  splitChapter,
  splitLines,
  stripMarkers,
  undoOverride,
} from './books.ts'
import { search } from './index/index.ts'
import { deleteSource, getSource, loadSource } from './registry.ts'
import { openMemoryDb } from './store/index.ts'

/** A small chapter laid out like the study repo's transcriptions. */
const CHAPTER = [
  '# Chapter 6: Filesystems',
  '',
  '> Source transcription. Printed pages 247–250.',
  '',
  '## Contents',
  '',
  '- [Disks](#disks) — p. 248',
  '  - [Disk Geometry](#disk-geometry) — p. 248',
  '- [Structure](#structure) — p. 249',
  '',
  '<a id="book-page-247"></a>',
  '<!-- source: ch06.pdf | chapter-pdf-page: 1 | book-page: 247 -->',
  '',
  'In Chapter 1, we introduced files.',
  '',
  '<a id="book-page-248"></a>',
  '<!-- source: ch06.pdf | chapter-pdf-page: 2 | book-page: 248 -->',
  '',
  '<a id="disks"></a>',
  '',
  '## Disks',
  '',
  'Files play a role.',
  '',
  '<a id="disk-geometry"></a>',
  '',
  '### Disk Geometry',
  'A platter is a disk.',
  '',
  '![Figure 6-1: A surface](../assets/ch06/figure-6-1.png)',
  '',
  '- one',
  '',
  '- two',
  '  continued',
  '',
  '```c',
  'int x;',
  '',
  'int y;',
  '```',
  '',
  'Files play a role.',
  '',
  '<a id="book-page-249"></a>',
  '<!-- source: ch06.pdf | chapter-pdf-page: 3 | book-page: 249 -->',
  '',
  'Still disks, on the next page.',
  '',
  '<a id="structure"></a>',
  '',
  '## Structure',
  '',
  'See [Disks](#disks).',
  '',
  '<a id="book-page-250"></a>',
  '<!-- source: ch06.pdf | chapter-pdf-page: 4 | book-page: 250 -->',
  '',
  '| a | b |',
  '|---|---|',
  '| 1 | 2 |',
  '',
].join('\n')

describe('scanBlocks', () => {
  it('reads headings, paragraphs, loose lists and fenced code as top-level blocks', () => {
    const blocks = scanBlocks(splitLines(CHAPTER))
    const kinds = blocks.map((b) => `${b.kind}:${b.text.split('\n')[0]}`)
    expect(kinds).toEqual([
      'heading:# Chapter 6: Filesystems',
      'quote:> Source transcription. Printed pages 247–250.',
      'heading:## Contents',
      'list:- [Disks](#disks) — p. 248',
      'other:In Chapter 1, we introduced files.',
      'heading:## Disks',
      'other:Files play a role.',
      'heading:### Disk Geometry',
      'other:A platter is a disk.',
      'other:![Figure 6-1: A surface](../assets/ch06/figure-6-1.png)',
      'list:- one',
      'code:```c',
      'other:Files play a role.',
      'other:Still disks, on the next page.',
      'heading:## Structure',
      'other:See [Disks](#disks).',
      'other:| a | b |',
    ])
    const code = blocks.find((b) => b.kind === 'code')
    expect(code?.text).toBe('```c\nint x;\n\nint y;\n```\n')
  })
})

describe('assignBlockIds', () => {
  it('gives repeated text different ids and is stable for the same chapter', () => {
    const blocks = scanBlocks(splitLines(CHAPTER))
    const ids = assignBlockIds('ch06', blocks).map((b) => b.id)
    expect(new Set(ids).size).toBe(ids.length)
    expect(ids.every((id) => /^b[0-9a-f]{6}$/.test(id))).toBe(true)
    expect(assignBlockIds('ch06', blocks).map((b) => b.id)).toEqual(ids)
    expect(assignBlockIds('ch07', blocks).map((b) => b.id)).not.toEqual(ids)
  })

  it('lengthens every id while two collide', () => {
    const many = Array.from({ length: 5000 }, (_, i) => `Paragraph ${i}.\n\n`).join('')
    const ids = assignBlockIds('ch01', scanBlocks(splitLines(many))).map((b) => b.id)
    expect(new Set(ids).size).toBe(ids.length)
    expect(ids[0]?.length).toBeGreaterThan(7)
  })

  it('hashes text with whitespace normalized', () => {
    const [a] = assignBlockIds('ch01', scanBlocks(splitLines('Some  text\nhere.\n')))
    const [b] = assignBlockIds('ch01', scanBlocks(splitLines('Some text here.\n')))
    expect(a?.hash).toBe(b?.hash)
  })
})

describe('splitChapter', () => {
  const split = splitChapter('ch06', CHAPTER)

  it('keeps the title, contents and opening paragraphs as the front matter', () => {
    expect(split.title).toBe('Chapter 6: Filesystems')
    expect(split.pages).toBe('247–250')
    expect(split.front.text).toContain('In Chapter 1, we introduced files.')
    expect(split.front.text).not.toContain('book-page-248')
    expect(split.block?.id).toBe(split.front.blocks[0]?.id)
  })

  it('starts each section at the anchors and page marker above its heading', () => {
    expect(split.sections.map((s) => [s.slug, s.pages, s.heading?.title])).toEqual([
      ['disks', '248–249', 'Disks'],
      ['structure', '249–250', 'Structure'],
    ])
    expect(split.sections[0]?.text.startsWith('<a id="book-page-248"></a>\n')).toBe(true)
    expect(split.sections[0]?.anchors).toEqual([
      'book-page-248',
      'disks',
      'disk-geometry',
      'book-page-249',
    ])
  })

  it('falls back to a slug of the heading when no anchor names it', () => {
    const s = splitChapter('ch01', '# T\n\n## The stat() Call\n\nText.\n')
    expect(s.sections[0]?.slug).toBe('the-stat-call')
    expect(slugify('The Kernel’s Filesystem Interface')).toBe('the-kernel-s-filesystem-interface')
  })

  it('makes a chapter with no ## headings one section named after the chapter', () => {
    const novel = [
      '# Chapter I',
      '',
      '> Extracted from `kafka.pdf`. Printed pages 4–5.',
      '',
      '## Contents',
      '',
      '',
      '<a id="book-page-4"></a>',
      '<!-- source: kafka.pdf | chapter-pdf-page: 1 | full-pdf-page: 4 | book-page: 4 -->',
      '',
      'One morning, Gregor woke.',
      '',
      '<a id="book-page-5"></a>',
      '<!-- source: kafka.pdf | chapter-pdf-page: 2 | full-pdf-page: 5 | book-page: 5 -->',
      '',
      'He lay on his back.',
      '',
    ].join('\n')
    const s = splitChapter('ch01', novel)
    expect(s.front.text).toContain('## Contents')
    expect(s.front.text).not.toContain('book-page-4')
    expect(s.sections.map((x) => [x.slug, x.pages, x.heading])).toEqual([
      ['chapter-i', '4–5', null],
    ])
    expect(s.sections[0]?.text.startsWith('<a id="book-page-4"></a>\n')).toBe(true)
    expect(s.sections[0]?.blocks.map((b) => b.text.trim())).toEqual([
      'One morning, Gregor woke.',
      'He lay on his back.',
    ])
    expect(s.front.text + (s.sections[0]?.text ?? '')).toBe(novel)
  })
})

describe('markBlocks and stripMarkers', () => {
  it('puts a marker directly above each block and round-trips to the original', () => {
    const split = splitChapter('ch06', CHAPTER)
    const lines = splitLines(CHAPTER)
    const parts = [split.front, ...split.sections]
    const marked = parts.map((p) => markBlocks(lines, p))
    expect(marked[1]).toContain(`<!-- b:${split.sections[0]?.heading?.id.slice(1)} -->\n## Disks\n`)
    // No marker inside fenced code.
    expect(marked[1]).toContain('int x;\n\nint y;')
    expect(marked.map(stripMarkers).join('')).toBe(CHAPTER)
  })

  it('round-trips text without a final newline', () => {
    const text = '# T\n\n## A\n\nLast line'
    const split = splitChapter('ch01', text)
    const lines = splitLines(text)
    const joined = [split.front, ...split.sections].map((p) => stripMarkers(markBlocks(lines, p)))
    expect(joined.join('')).toBe(text)
  })
})

async function transcriptionFolder(chapter = CHAPTER): Promise<string> {
  const folder = await tempDir('corvus-book-')
  await mkdir(join(folder, 'chapters'))
  await mkdir(join(folder, 'assets', 'ch06'), { recursive: true })
  await writeFile(join(folder, 'chapters', '06-filesystems.md'), chapter)
  await writeFile(join(folder, 'assets', 'ch06', 'figure-6-1.png'), Buffer.from([0x89, 0, 1, 2]))
  return folder
}

describe('buildBook', () => {
  it('refuses a figure that the book does not have', async () => {
    const built = buildBook({
      chapter: '06',
      transcription: {
        chapterFile: '06-filesystems.md',
        text: CHAPTER,
        bytes: Buffer.from(CHAPTER),
        figures: [],
      },
      title: 'Book',
      author: 'Author',
      origin: { kind: 'transcription', folder: null },
    })
    expect(built.errors).toEqual([
      "ch06/01-disks.md: figure ../assets/ch06/figure-6-1.png isn't in the book",
    ])
  })

  it('refuses a transcription whose own lines look like markers', () => {
    const text = `${CHAPTER}<!-- b:abcdef -->\n`
    const built = buildBook({
      chapter: '06',
      transcription: { chapterFile: 'x.md', text, bytes: Buffer.from(text), figures: [] },
      title: 'Book',
      author: 'Author',
      origin: { kind: 'transcription', folder: null },
    })
    expect(built.errors).toContain("The reading copy doesn't join back to x.md byte for byte")
  })
})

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

    // The reading copy is indexed as reference; book.yaml and original/ aren't.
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
    // A missing folder is named before a missing title.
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

describe('alignBlocks', () => {
  it('keeps unchanged blocks and a block changed alone between two of them', () => {
    expect(alignBlocks(['a', 'b', 'c'], ['a', 'B', 'c'])).toEqual([0, 1, 2])
    expect(alignBlocks(['a', 'b', 'c'], ['a', 'x', 'b', 'c'])).toEqual([0, null, 1, 2])
    expect(alignBlocks(['a', 'b', 'c'], ['a', 'c'])).toEqual([0, 2])
    // Two changed blocks side by side are new.
    expect(alignBlocks(['a', 'b', 'c', 'd'], ['a', 'x', 'y', 'd'])).toEqual([0, null, null, 3])
    // The section's start and end count as anchors.
    expect(alignBlocks(['h', 'b'], ['H', 'b'])).toEqual([0, 1])
    expect(alignBlocks([], ['a'])).toEqual([null])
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
    // Heading, "Files play a role.", heading, edited "A platter…", figure, list, code: kept.
    expect(newDisks.slice(0, 7)).toEqual(oldDisks.slice(0, 7))
    // The second "Files play a role." was deleted; "Still disks" keeps its id.
    expect(newDisks).toContain(oldDisks[8])
    expect(newDisks).not.toContain(oldDisks[7])
    // The inserted paragraph's id is new to the book.
    const inserted = newDisks.at(-1) ?? ''
    expect(before.has(inserted)).toBe(false)
    // The edited paragraph kept its id with a new hash.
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
    // Chapter 7's front matter is only its title, which has nothing to index on its own.
    expect(result.index).toMatchObject({ added: 1, unchanged: 1, removed: 0 })
    const book = await readBook(await loadSource(db, 'bk'))
    expect(book.chapters.map((c) => c.id)).toEqual(['ch06', 'ch07'])
    expect(await readFile(kept, 'utf8')).toContain('<!-- sentinel -->')
    expect(existsSync(join(booksDir, 'bk', 'assets', 'ch06', 'figure-6-1.png'))).toBe(true)
    expect(existsSync(join(booksDir, 'bk', 'original', '06-filesystems.md'))).toBe(true)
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
    // Every file but chapter 7's front matter, which is only its title.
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
    // Page images aren't indexed or listed.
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
    // The table's paragraph changes; the hyphen's doesn't.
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
  // Pages keyed as a full-PDF extraction keys them.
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
    // The next extraction gives the extractor's text again.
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

describe('applyOverrides and shiftFlags', () => {
  it('replaces whole lines only, in order, and counts what it misses', () => {
    const text = 'a\nfoo bar\nb\nfoo\n'
    const r = applyOverrides(text, [
      { oldText: 'foo', newText: 'FOO\nFOO' },
      { oldText: 'nope', newText: 'x' },
    ])
    expect(r.text).toBe('a\nfoo bar\nb\nFOO\nFOO\n')
    expect(r.edits).toEqual([{ line: 3, oldLines: 1, newLines: 2 }])
    expect(r.missed).toBe(1)
  })

  it('moves flags below a fix and drops flags on fixed text', () => {
    const f = (id: string, line: number | null) => ({
      id,
      chapter: '06',
      page: 1,
      pdf_page: 1,
      kind: 'k',
      reason: 'r',
      block: '',
      line,
      image: 'flags/page-001.png',
    })
    const out = shiftFlags(
      [f('above', 1), f('on', 3), f('below', 5), f('page', null)],
      [{ line: 3, oldLines: 1, newLines: 3 }],
    )
    expect(out.map((x) => [x.id, x.line])).toEqual([
      ['above', 1],
      ['below', 7],
      ['page', null],
    ])
  })
})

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
    // Figures and page images are still there.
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
    // The extraction again (same text, same flag): the fix is replayed and its flag dropped.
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
    // The second "Files play a role.": the one right above the page break.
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

    // Replayed on re-extraction, and the ids stay put.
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

describe('custom section splits for chapters without ## headings', () => {
  const NOVEL = [
    '# Chapter I',
    '',
    '> Extracted from `kafka.pdf`. Printed pages 4–6.',
    '',
    '## Contents',
    '',
    '<a id="book-page-4"></a>',
    '<!-- source: kafka.pdf | chapter-pdf-page: 1 | full-pdf-page: 4 | book-page: 4 -->',
    '',
    'One morning, Gregor Samsa woke from troubled dreams.',
    '',
    'He lay on his armor-like back.',
    '',
    '<a id="book-page-5"></a>',
    '<!-- source: kafka.pdf | chapter-pdf-page: 2 | full-pdf-page: 5 | book-page: 5 -->',
    '',
    'A gentle knock came at the door.',
    '',
    'His mother called out softly.',
    '',
    '<a id="book-page-6"></a>',
    '<!-- source: kafka.pdf | chapter-pdf-page: 3 | full-pdf-page: 6 | book-page: 6 -->',
    '',
    'The chief clerk arrived to inquire.',
    '',
  ].join('\n')

  it('splits a headingless chapter between paragraphs, stores plain labels, and round-trips byte for byte', () => {
    const base = splitChapter('ch01', NOVEL)
    const body = base.sections[0]?.blocks ?? []
    expect(body).toHaveLength(5)
    const splits = [
      { block: body[0]?.id ?? '', title: 'Gregor wakes up' },
      { block: body[2]?.id ?? '', title: 'Knock at the door' },
      { block: body[4]?.id ?? '', title: 'The chief clerk' },
    ]
    const s = splitChapter('ch01', NOVEL, splits)
    expect(s.sections.map((p) => [p.slug, p.title, p.pages, p.generated])).toEqual([
      ['gregor-wakes-up', 'Gregor wakes up', '4', true],
      ['knock-at-the-door', 'Knock at the door', '5', true],
      ['the-chief-clerk', 'The chief clerk', '6', true],
    ])
    // Anchors and page markers above a split paragraph open its section.
    expect(s.sections[1]?.text.startsWith('<a id="book-page-5"></a>\n')).toBe(true)
    expect(s.sections[2]?.text.startsWith('<a id="book-page-6"></a>\n')).toBe(true)
    // Round-trip byte for byte without inserting headings into the chapter text.
    const lines = splitLines(NOVEL)
    const joined = [s.front, ...s.sections].map((p) => stripMarkers(markBlocks(lines, p))).join('')
    expect(joined).toBe(NOVEL)
  })

  it('prepends the chapter title when the first split starts after the opening paragraph and deduplicates slugs', () => {
    const base = splitChapter('ch01', NOVEL)
    const body = base.sections[0]?.blocks ?? []
    const s = splitChapter('ch01', NOVEL, [
      { block: body[2]?.id ?? '', title: 'Scene' },
      { block: body[4]?.id ?? '', title: 'Scene' },
    ])
    expect(s.sections.map((p) => [p.slug, p.title])).toEqual([
      ['chapter-i', 'Chapter I'],
      ['scene', 'Scene'],
      ['scene-2', 'Scene'],
    ])
  })

  it('rejects splits on chapters that already have ## headings or invalid block order', () => {
    const base = splitChapter('ch06', CHAPTER)
    const first = base.sections[0]?.blocks[0]?.id ?? ''
    expect(() => splitChapter('ch06', CHAPTER, [{ block: first, title: 'Custom' }])).toThrow(
      /already has ## headings/,
    )
    const novelBlocks = splitChapter('ch01', NOVEL).sections[0]?.blocks ?? []
    expect(() =>
      splitChapter('ch01', NOVEL, [
        { block: novelBlocks[3]?.id ?? '', title: 'Second' },
        { block: novelBlocks[1]?.id ?? '', title: 'First' },
      ]),
    ).toThrow(/ascending order/)
    expect(() => splitChapter('ch01', NOVEL, [{ block: 'b000000', title: 'Missing' }])).toThrow(
      /not a body block/,
    )
  })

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

    // Pin an aside on the paragraph that will move into section 2.
    await addAsides(
      db,
      'kafka',
      parseAsideFile(`- block: ${knockBlock.id}\n  title: Door\n  body: Turning point.`),
    )

    // Split the chapter into 3 sections.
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

    // Every block kept its original id and the aside followed its block into the new file.
    const afterBlocks = await bookBlocks(await loadSource(db, 'kafka'))
    for (const b of beforeBlocks) {
      expect(afterBlocks.get(b.id)).toBeDefined()
    }
    const asides = await listAsides(db, 'kafka')
    expect(asides.map((a) => [a.block, a.file, a.stale, a.missing])).toEqual([
      [knockBlock.id, 'ch01/02-at-the-door.md', false, false],
    ])

    // Fixing a typo in the split-start block preserves the custom sections and labels!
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

    // Resetting custom splits restores the single chapter section and keeps block ids.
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
