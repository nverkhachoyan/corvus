import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chapterProblems, sameChapters } from '@corvus/shared/ingest'
import { afterEach, describe, expect, it } from 'vitest'
import { listBookFlags } from './book-flags.ts'
import {
  addJobBook,
  createIngestRunner,
  createReextractJob,
  IngestBusyError,
  ingestJobDto,
} from './ingest.ts'
import { getNotebook } from './notebooks.ts'
import { getSource } from './registry.ts'
import {
  createIngestJob,
  jobPageImage,
  listIngestJobs,
  readIngestJob,
  settleIngestJobs,
  updateIngestJob,
} from './sources/books.ts'
import { openMemoryDb } from './store/index.ts'

const dirs: string[] = []
afterEach(async () => {
  for (const key of ['FAKE_FAIL', 'FAKE_HANG', 'FAKE_SLOW']) delete process.env[key]
  await Promise.all(dirs.splice(0).map((d) => rm(d, { recursive: true, force: true })))
})

/**
 * Stands in for the Python extractor. `outline` proposes one chapter over 10 pages; `extract
 * --chapters` writes each chapter with a page marker and a paragraph per page, printing
 * progress on stderr; `render` writes a page image. FAKE_FAIL, FAKE_HANG and FAKE_SLOW steer it.
 */
const FAKE = `
const { mkdirSync, readFileSync, writeFileSync } = require('node:fs')
const { join } = require('node:path')
const [, , cmd, ...rest] = process.argv
if (cmd === 'outline') {
  console.log(JSON.stringify({ pages: 10, outline: false, chapters: [{ number: '01', title: '', first: 1, last: 10 }] }))
} else if (cmd === 'render') {
  const [, out, , page] = rest
  mkdirSync(out, { recursive: true })
  writeFileSync(join(out, 'page-' + page.padStart(3, '0') + '.png'), 'png ' + page)
  console.log('{}')
} else if (cmd === 'extract') {
  const [pdf, out, , list] = rest
  if (process.env.FAKE_FAIL) { console.error('Traceback\\nValueError: bad page'); process.exit(1) }
  const go = () => {
    const chapters = JSON.parse(readFileSync(list, 'utf8'))
    const total = chapters.reduce((n, c) => n + c.last - c.first + 1, 0)
    let done = 0
    mkdirSync(join(out, 'chapters'), { recursive: true })
    const summary = []
    for (const c of chapters) {
      let text = '# ' + c.title + '\\n\\n'
      for (let p = c.first; p <= c.last; p++) {
        text += '<a id="book-page-' + p + '"></a>\\n<!-- source: book.pdf | full-pdf-page: ' + p + ' | book-page: ' + p + ' -->\\n\\nText of page ' + p + (process.env.FAKE_SLOW ? ' again' : '') + '.\\n\\n'
        console.error(JSON.stringify({ progress: { phase: 'pages', done: ++done, total } }))
      }
      const file = 'chapters/' + c.number + '-ch.md'
      writeFileSync(join(out, file), text)
      summary.push({ number: c.number, title: c.title, file, blocks: c.last - c.first + 1, figures: 0 })
    }
    writeFileSync(join(out, 'flags.json'), JSON.stringify({ version: 1, flags: [] }))
    console.log(JSON.stringify({ chapters: summary, pages: total, flags: 0, seconds: 0.1 }))
  }
  if (process.env.FAKE_HANG) setTimeout(go, 60000)
  else if (process.env.FAKE_SLOW) setTimeout(go, 300)
  else go()
}
`

async function setup() {
  const root = await mkdtemp(join(tmpdir(), 'corvus-ingest-'))
  dirs.push(root)
  const script = join(root, 'fake-extract.cjs')
  await writeFile(script, FAKE)
  const dataDir = join(root, 'data')
  await mkdir(dataDir)
  const extractor = { file: process.execPath, args: [script] }
  const db = openMemoryDb()
  const runner = createIngestRunner({ db, dataDir, providers: [], extractor })
  const dirsOwned = { uploadsDir: join(dataDir, 'uploads'), booksDir: join(dataDir, 'books') }
  const upload = () =>
    createIngestJob({
      dataDir,
      name: 'The Book.pdf',
      bytes: Buffer.from('%PDF-1.7\n'),
      extractor,
    })
  return { db, dataDir, extractor, runner, dirs: dirsOwned, upload }
}

const TWO = [
  { number: '01', title: 'One', first: 2, last: 4 },
  { number: '02', title: 'Two', first: 5, last: 9 },
]

describe('chapterProblems', () => {
  it('accepts chapters with gaps and refuses bad numbers, ranges and overlaps', () => {
    expect(chapterProblems(TWO, 10)).toEqual([])
    expect(chapterProblems([], 10)).toEqual(['Add at least one chapter'])
    expect(
      chapterProblems(
        [
          { number: '1', title: '', first: 1, last: 2 },
          { number: '02', title: '', first: 0, last: 3 },
          { number: '03', title: '', first: 6, last: 5 },
          { number: '03', title: '', first: 7, last: 11 },
          { number: '05', title: '', first: 9, last: 10 },
        ],
        10,
      ),
    ).toEqual([
      'A chapter number is two digits, like 01',
      'Chapter 02: pages run from 1 to 10',
      'Chapter 03 ends before it starts',
      'Chapter 03 is listed twice',
      'Chapter 03: pages run from 1 to 10',
      'Chapters 02 and 1 share page 1',
      'Chapters 03 and 05 share page 9',
    ])
    expect(sameChapters(TWO, [...TWO])).toBe(true)
    expect(sameChapters(TWO, TWO.slice(0, 1))).toBe(false)
  })
})

describe('ingest jobs', () => {
  it('makes a job from uploaded bytes with chapters proposed by the outline', async () => {
    const { dataDir, upload, extractor } = await setup()
    const job = await upload()
    expect(job.id).toMatch(/^the-book-[0-9a-f]{8}$/)
    expect(job.pdf.file).toBe('the-book.pdf')
    expect(job.state).toMatchObject({
      status: 'ready',
      pageCount: 10,
      chapters: [{ number: '01', title: '', first: 1, last: 10 }],
      extracted: null,
    })
    expect(await readIngestJob(dataDir, job.id)).toEqual(job)
    expect((await listIngestJobs(dataDir)).map((j) => j.id)).toEqual([job.id])
    expect(String(await jobPageImage(job, 3, extractor))).toBe('png 3')
    await expect(jobPageImage(job, 11, extractor)).rejects.toThrow(/No page 11/)
    await expect(
      createIngestJob({ dataDir, name: 'x.pdf', bytes: Buffer.from('hello'), extractor }),
    ).rejects.toThrow(/Not a PDF/)
    expect((await listIngestJobs(dataDir)).length).toBe(1)
  })

  it('reads a job the CLI made, with no state, as extracted', async () => {
    const { dataDir } = await setup()
    const folder = join(dataDir, 'ingest', 'old-00000000')
    await mkdir(join(folder, 'chapters'), { recursive: true })
    await writeFile(
      join(folder, 'job.json'),
      JSON.stringify({
        id: 'old-00000000',
        folder,
        pdf: { file: 'b.pdf', sha256: 'a'.repeat(64), path: '/elsewhere' },
        pages: null,
        createdAt: '2026-12-01T00:00:00.000Z',
      }),
    )
    await writeFile(
      join(folder, 'chapters', '03-x.md'),
      '# Third\n\n<!-- source: b.pdf | full-pdf-page: 7 -->\n\nx\n\n<!-- source: b.pdf | full-pdf-page: 9 -->\n',
    )
    const job = await readIngestJob(dataDir, 'old-00000000')
    expect(job.pdf.path).toBe(join(folder, 'pdf', 'b.pdf'))
    expect(job.state).toMatchObject({
      status: 'extracted',
      chapters: [{ number: '03', title: 'Third', first: 7, last: 9 }],
    })
  })
})

describe('the runner', () => {
  it('extracts in the background with progress, one job at a time', async () => {
    const { dataDir, runner, upload } = await setup()
    const job = await upload()
    const other = await upload()
    process.env.FAKE_SLOW = '1'
    const started = await runner.start(job.id, { chapters: TWO, agent: null })
    expect(started.state).toMatchObject({ status: 'extracting', chapters: TWO })
    expect(runner.running()).toBe(job.id)
    expect(runner.progress(job.id)).toEqual({ phase: 'pages', done: 0, total: 8 })
    expect(runner.progress(other.id)).toBeNull()
    await expect(runner.start(other.id, { chapters: TWO, agent: null })).rejects.toThrow(
      IngestBusyError,
    )
    await runner.idle()
    expect(runner.running()).toBeNull()
    const done = await readIngestJob(dataDir, job.id)
    expect(done.state).toMatchObject({ status: 'extracted', extracted: TWO, error: null })
    expect(done.state.summary?.chapters.map((c) => c.number)).toEqual(['01', '02'])
    expect(await readFile(join(done.folder, 'chapters', '02-ch.md'), 'utf8')).toContain(
      'Text of page 9 again.',
    )
    expect(ingestJobDto(done, null)).toMatchObject({ status: 'extracted', progress: null })
  })

  it('refuses a bad chapter list, and keeps the last output when a run fails', async () => {
    const { dataDir, runner, upload } = await setup()
    const job = await upload()
    await expect(
      runner.start(job.id, {
        chapters: [{ number: '01', title: '', first: 1, last: 11 }],
        agent: null,
      }),
    ).rejects.toThrow(/pages run from 1 to 10/)
    await runner.start(job.id, { chapters: TWO, agent: null })
    await runner.idle()
    process.env.FAKE_FAIL = '1'
    await runner.start(job.id, { chapters: TWO.slice(0, 1), agent: null })
    await runner.idle()
    const failed = await readIngestJob(dataDir, job.id)
    expect(failed.state).toMatchObject({ status: 'failed', extracted: TWO })
    expect(failed.state.error).toBe('The extractor failed:\nTraceback\nValueError: bad page')
    expect(existsSync(join(failed.folder, 'chapters', '02-ch.md'))).toBe(true)
  })

  it('cancels a running job, which then fails as cancelled', async () => {
    const { dataDir, runner, upload } = await setup()
    const job = await upload()
    process.env.FAKE_HANG = '1'
    await runner.start(job.id, { chapters: TWO, agent: null })
    expect(await runner.cancel('someone-else')).toBe(false)
    expect(await runner.cancel(job.id)).toBe(true)
    expect((await readIngestJob(dataDir, job.id)).state).toMatchObject({
      status: 'failed',
      error: 'Cancelled',
    })
    expect(runner.running()).toBeNull()
  })

  it('on start, fails jobs a restart cut off and deletes stale ones', async () => {
    const { dataDir, upload } = await setup()
    const cut = await upload()
    const old = await upload()
    await updateIngestJob(dataDir, cut.id, { status: 'extracting' })
    const later = new Date(Date.parse(old.state.updatedAt) + 1000)
    const result = await settleIngestJobs(dataDir, { maxAgeMs: 60_000, now: later })
    expect(result).toEqual({ interrupted: [cut.id], removed: [] })
    expect((await readIngestJob(dataDir, cut.id)).state).toMatchObject({
      status: 'failed',
      error: 'Interrupted by a server restart',
    })
    const muchLater = new Date(Date.now() + 120_000)
    const swept = await settleIngestJobs(dataDir, { maxAgeMs: 60_000, now: muchLater })
    expect(swept.removed.sort()).toEqual([cut.id, old.id].sort())
    expect(await listIngestJobs(dataDir)).toEqual([])
  })
})

describe('adding a job', () => {
  it('adds every chapter to a new book in a new notebook, then deletes the job', async () => {
    const { db, dataDir, runner, dirs: owned, upload } = await setup()
    const job = await upload()
    await runner.start(job.id, { chapters: TWO, agent: null })
    await runner.idle()
    await updateIngestJob(dataDir, job.id, { chapters: TWO.slice(0, 1) })
    const request = { bookId: 'the-book', title: 'The Book', author: 'A. Writer' }
    await expect(
      addJobBook(db, { dataDir, dirs: owned, jobId: job.id, runner, request }),
    ).rejects.toThrow(/changed since they were extracted/)
    await updateIngestJob(dataDir, job.id, { chapters: TWO })

    const result = await addJobBook(db, {
      dataDir,
      dirs: owned,
      jobId: job.id,
      runner,
      request: { ...request, notebookName: 'Novels' },
    })
    expect(result).toEqual({
      notebookId: 'novels',
      bookId: 'the-book',
      chapters: ['ch01', 'ch02'],
      flags: 0,
    })
    expect(getNotebook(db, 'novels')?.name).toBe('Novels')
    expect(getSource(db, 'the-book')).toMatchObject({ kind: 'book', notebookId: 'novels' })
    expect(await listIngestJobs(dataDir)).toEqual([])
  })

  it('removes a half-added book and the notebook made for it', async () => {
    const { db, dataDir, runner, dirs: owned, upload } = await setup()
    const job = await upload()
    // Chapter 02 has a title the book can't take: an empty chapter after its front matter.
    await runner.start(job.id, { chapters: TWO, agent: null })
    await runner.idle()
    await writeFile(join(job.folder, 'chapters', '02-ch.md'), '# Two\n')
    await expect(
      addJobBook(db, {
        dataDir,
        dirs: owned,
        jobId: job.id,
        runner,
        request: { bookId: 'b', title: 'B', author: 'A', notebookName: 'Temp' },
      }),
    ).rejects.toThrow()
    expect(getSource(db, 'b')).toBeNull()
    expect(getNotebook(db, 'temp')).toBeNull()
    expect((await listIngestJobs(dataDir)).length).toBe(1)
  })

  it('re-extracts a chapter of a PDF book and replaces it, keeping its block ids', async () => {
    const { db, dataDir, runner, dirs: owned, upload, extractor } = await setup()
    const job = await upload()
    await runner.start(job.id, { chapters: TWO, agent: null })
    await runner.idle()
    await addJobBook(db, {
      dataDir,
      dirs: owned,
      jobId: job.id,
      runner,
      request: { bookId: 'b', title: 'B', author: 'A', notebookId: 'default' },
    })

    const again = await createReextractJob(db, { dataDir, bookId: 'b', chapter: 'ch02', extractor })
    expect(again.state).toMatchObject({
      status: 'ready',
      chapters: [{ number: '02', title: 'Two', first: 5, last: 9 }],
      target: { book: 'b', chapter: '02', notebookId: 'default' },
    })
    await expect(runner.start(again.id, { chapters: TWO, agent: null })).rejects.toThrow(
      /one chapter, 02/,
    )
    await runner.start(again.id, { chapters: again.state.chapters, agent: null })
    await runner.idle()
    const result = await addJobBook(db, {
      dataDir,
      dirs: owned,
      jobId: again.id,
      runner,
      request: { bookId: 'ignored', title: '', author: '' },
    })
    expect(result).toMatchObject({ bookId: 'b', notebookId: 'default', chapters: ['ch02'] })
    expect(listBookFlags(db, 'b')).toEqual([])
    await expect(
      createReextractJob(db, { dataDir, bookId: 'b', chapter: 'ch07', extractor }),
    ).rejects.toThrow(/has no ch07/)
  })
})
