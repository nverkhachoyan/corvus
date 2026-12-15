import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, readdir, readFile, rename, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tempDir } from '@corvus/testing/server'
import { describe, expect, it } from 'vitest'
import {
  checkBookFiles,
  createBookSource,
  extractPdf,
  readIngestJob,
  removeBook,
  removeBookLeftovers,
  removeIngestJob,
  restoreReplacedBook,
  writeBook,
  writeBookChapter,
} from './books.ts'
import { roleFor } from './paths.ts'

const FILES = [
  { path: 'book.yaml', data: 'title: x\n' },
  { path: 'original/06-files.md', data: '# Files\n' },
  { path: 'ch06/00-front.md', data: '# Files\n' },
  { path: 'ch06/01-disks.md', data: '## Disks\n' },
  { path: 'assets/ch06/figure-6-1.png', data: new Uint8Array([0x89, 0, 1]) },
]

describe('checkBookFiles', () => {
  it('accepts nested book paths and figures as bytes', () => {
    expect(checkBookFiles(FILES)).toEqual([])
  })

  it('refuses escapes, hidden or odd paths, duplicates and a book without book.yaml', () => {
    expect(
      checkBookFiles([
        { path: '../x.md', data: '' },
        { path: 'ch06/.hidden.md', data: '' },
        { path: '/abs.md', data: '' },
        { path: 'a.md', data: 'a\0b' },
        { path: 'a.md', data: '' },
      ]),
    ).toEqual([
      'A book needs a book.yaml',
      'Invalid file path: ../x.md',
      'Invalid file path: ch06/.hidden.md',
      'Invalid file path: /abs.md',
      'a.md looks like a binary file',
      'Duplicate file: a.md',
    ])
  })
})

describe('writeBook and removeBook', () => {
  it('writes a whole book, refuses to overwrite it, swaps it in with replace', async () => {
    const booksDir = join(await tempDir('corvus-books-'), 'books')
    const root = await writeBook(booksDir, 'b', FILES)
    expect(await readFile(join(root, 'ch06', '01-disks.md'), 'utf8')).toBe('## Disks\n')
    expect([...(await readFile(join(root, 'assets', 'ch06', 'figure-6-1.png')))]).toEqual([
      0x89, 0, 1,
    ])
    await expect(writeBook(booksDir, 'b', FILES)).rejects.toThrow(/already exists/)
    await writeBook(booksDir, 'b', [{ path: 'book.yaml', data: 'title: y\n' }], { replace: true })
    expect(await readdir(root)).toEqual(['book.yaml'])
    expect((await readdir(booksDir)).filter((n) => n.startsWith('.'))).toEqual([])

    await expect(removeBook(booksDir, join(booksDir, '..'))).rejects.toThrow(/Not a book folder/)
    await removeBook(booksDir, root)
    expect(existsSync(root)).toBe(false)
    expect((await readdir(booksDir)).filter((n) => n.startsWith('.'))).toEqual([])
    await expect(removeBook(booksDir, root)).resolves.toBeUndefined()
  })
})

describe('restoreReplacedBook', () => {
  it('puts back the copy moved aside last when the book folder is missing', async () => {
    const booksDir = join(await tempDir('corvus-books-'), 'books')
    const older = await writeBook(booksDir, 'older', [{ path: 'book.yaml', data: 'title: 1\n' }])
    const newer = await writeBook(booksDir, 'newer', [{ path: 'book.yaml', data: 'title: 2\n' }])
    const first = `.previous-b-${randomUUID()}`
    const second = `.previous-b-${randomUUID()}`
    await rename(older, join(booksDir, first))
    await new Promise((resolve) => setTimeout(resolve, 20))
    await rename(newer, join(booksDir, second))

    expect(await restoreReplacedBook(booksDir, 'b')).toBe(second)
    expect(await readFile(join(booksDir, 'b', 'book.yaml'), 'utf8')).toBe('title: 2\n')
    expect(await removeBookLeftovers(booksDir, 'b')).toBe(1)
    expect(await readdir(booksDir)).toEqual(['b'])
  })

  it('leaves the aside copy for the tidy when the book is in place, and needs one to act', async () => {
    const booksDir = join(await tempDir('corvus-books-'), 'books')
    await writeBook(booksDir, 'b', FILES)
    await mkdir(join(booksDir, `.previous-b-${randomUUID()}`))
    await mkdir(join(booksDir, `.previous-bb-${randomUUID()}`))
    expect(await restoreReplacedBook(booksDir, 'b')).toBeNull()
    expect(await restoreReplacedBook(booksDir, 'gone')).toBeNull()
    expect(await restoreReplacedBook(join(booksDir, 'none'), 'b')).toBeNull()
    await expect(restoreReplacedBook(booksDir, '../b')).rejects.toThrow(/Not a book folder/)
    expect(await readFile(join(booksDir, 'b', 'book.yaml'), 'utf8')).toBe('title: x\n')
  })
})

describe('writeBookChapter', () => {
  it('leaves book.yaml as it was when a file of the chapter fails to go in', async () => {
    const booksDir = join(await tempDir('corvus-books-'), 'books')
    const root = await writeBook(booksDir, 'bk', FILES)
    await mkdir(join(root, 'ch06', '02-dirs.md', 'in-the-way'), { recursive: true })
    await expect(
      writeBookChapter(booksDir, 'bk', [
        { path: 'book.yaml', data: 'title: y\n' },
        { path: 'ch06/02-dirs.md', data: '## Dirs\n' },
      ]),
    ).rejects.toThrow()
    expect(await readFile(join(root, 'book.yaml'), 'utf8')).toBe('title: x\n')
    const left = [...(await readdir(root)), ...(await readdir(join(root, 'ch06')))]
    expect(left.filter((name) => name.startsWith('.tmp-'))).toEqual([])
  })
})

describe('createBookSource', () => {
  it('lists only the reading copy, all of it reference', async () => {
    const root = await writeBook(join(await tempDir('corvus-books-'), 'books'), 'b', FILES)
    const source = createBookSource('b', root)
    expect(source.kind).toBe('book')
    expect((await source.list()).map((e) => e.path)).toEqual([
      'ch06/00-front.md',
      'ch06/01-disks.md',
    ])
    expect(roleFor(source.config, 'ch06/01-disks.md')).toBe('reference')
    expect(await source.read('book.yaml')).toBe('title: x\n')
  })

  it('leaves out a temp file a chapter write cut off by a crash left in the book', async () => {
    const root = await writeBook(join(await tempDir('corvus-books-'), 'books'), 'b', FILES)
    await writeFile(join(root, 'ch06', `.tmp-${randomUUID()}`), '## Disks, half written\n')
    const source = createBookSource('b', root)
    expect((await source.list()).map((e) => e.path)).toEqual([
      'ch06/00-front.md',
      'ch06/01-disks.md',
    ])
  })
})

describe('extractPdf', () => {
  /** Stands in for the Python extractor: writes a transcription folder and prints a summary. */
  const FAKE = `
const { mkdirSync, writeFileSync } = require('node:fs')
const { join } = require('node:path')
const [, , cmd, pdf, out, ...rest] = process.argv
if (process.env.FAKE_FAIL === 'explained') { console.error('Traceback\\nURLError'); console.error(JSON.stringify({ error: "Couldn't download the PDF layout model" })); process.exit(3) }
if (process.env.FAKE_FAIL) { console.error('Traceback\\nValueError: no outline'); process.exit(1) }
mkdirSync(join(out, 'chapters'), { recursive: true })
writeFileSync(join(out, 'chapters', '06-files.md'), '# Files\\n')
writeFileSync(join(out, 'args.json'), JSON.stringify({ cmd, pdf, rest }))
console.log(JSON.stringify({ chapters: [{ number: '06', title: 'Files', file: 'chapters/06-files.md', blocks: 1, figures: 0 }], pages: 2, flags: 0, seconds: 0.1 }))
`

  async function setup() {
    const root = await tempDir('corvus-books-')
    const script = join(root, 'fake-extract.cjs')
    await writeFile(script, FAKE)
    const pdf = join(root, 'My Book.pdf')
    await writeFile(pdf, '%PDF-1.7\n')
    return {
      dataDir: join(root, 'data'),
      pdf,
      extractor: { file: process.execPath, args: [script] },
    }
  }

  it('runs the extractor into a job folder with a copy of the PDF, and reads the job back', async () => {
    const { dataDir, pdf, extractor } = await setup()
    const { job, summary } = await extractPdf({ dataDir, pdf, pages: '1-2', extractor })
    expect(summary).toMatchObject({ pages: 2, flags: 0 })
    expect(job.folder.startsWith(join(dataDir, 'ingest', 'my-book-'))).toBe(true)
    expect(job.pdf).toMatchObject({ file: 'my-book.pdf' })
    expect(await readFile(job.pdf.path, 'utf8')).toBe('%PDF-1.7\n')
    const args = JSON.parse(await readFile(join(job.folder, 'args.json'), 'utf8'))
    expect(args).toEqual({ cmd: 'extract', pdf: job.pdf.path, rest: ['--pages', '1-2'] })
    expect(await readIngestJob(dataDir, job.id)).toEqual(job)
    await removeIngestJob(dataDir, job.id)
    expect(existsSync(job.folder)).toBe(false)
  })

  it('refuses what is not a PDF and leaves no job when the extractor fails', async () => {
    const { dataDir, pdf, extractor } = await setup()
    const txt = join(dataDir, '..', 'notes.txt')
    await writeFile(txt, 'hello')
    await expect(extractPdf({ dataDir, pdf: txt, extractor })).rejects.toThrow(/Not a PDF/)
    process.env.FAKE_FAIL = '1'
    try {
      await expect(extractPdf({ dataDir, pdf, extractor })).rejects.toThrow(
        /extractor failed:\nTraceback\nValueError: no outline/,
      )
      process.env.FAKE_FAIL = 'explained'
      await expect(extractPdf({ dataDir, pdf, extractor })).rejects.toThrow(
        /^Couldn't download the PDF layout model$/,
      )
    } finally {
      delete process.env.FAKE_FAIL
    }
    expect(await readdir(join(dataDir, 'ingest'))).toEqual([])
    await expect(readIngestJob(dataDir, '../x')).rejects.toThrow(/Not an extraction job/)
  })
})
