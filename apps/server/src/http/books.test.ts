import { existsSync } from 'node:fs'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { PassageCardDto } from '@corvus/shared/artifacts'
import type { BookDto } from '@corvus/shared/books'
import type { SourceDto } from '@corvus/shared/sources'
import type { ActivityDayDetailDto, StudyActivityDto } from '@corvus/shared/study-activity'
import { tempDir } from '@corvus/testing/server'
import { describe, expect, it } from 'vitest'
import { saveArtifact } from '../artifacts/store.ts'
import { addBook } from '../books/add.ts'
import { buildBook } from '../books/build.ts'
import { indexSource } from '../index/indexer.ts'
import { addSource } from '../registry.ts'
import { writeBook } from '../sources/books.ts'
import { createTestApp } from './app.fixtures.ts'

describe('HTTP books routes', () => {
  it("lists the notebook's cards that cite a book under the paragraphs they cite", async () => {
    const dataDir = await tempDir('corvus-book-cards-http-')
    const booksDir = join(dataDir, 'books')
    const text = '# Chapter 6: Files\n\nIntro.\n\n## Disks\n\nPlatters.\n'
    const built = buildBook({
      chapter: '06',
      transcription: { chapterFile: '06-files.md', text, bytes: Buffer.from(text), figures: [] },
      title: 'A Book',
      author: 'An Author',
      origin: { kind: 'transcription', folder: null },
    })
    const root = await writeBook(booksDir, 'the-book', built.files)
    const { db, app } = createTestApp({ booksDir })
    await addSource(db, { id: 'the-book', notebookId: 'default', kind: 'book', rootPath: root })
    const disks = built.files.find((f) => f.path === 'ch06/01-disks.md')?.data
    if (typeof disks !== 'string') throw new Error('no section text')
    const line = disks.split('\n').indexOf('Platters.') + 1
    saveArtifact(db, {
      kind: 'flashcards',
      title: 'Deck',
      scope: { query: 'disks' },
      model: 'test-model',
      notebookId: 'default',
      threadId: null,
      provenance: [],
      payload: {
        cards: [
          { front: 'What?', back: 'Platters', citations: [`the-book:ch06/01-disks.md#L${line}`] },
        ],
      },
    })

    const res = await app.request('/api/notebooks/default/books/the-book/cards')
    expect(res.status).toBe(200)
    const cards = (await res.json()) as PassageCardDto[]
    expect(cards).toMatchObject([{ file: 'ch06/01-disks.md', front: 'What?', state: 'new' }])
    expect(cards[0]?.block).toMatch(/^b[0-9a-f]{6,}$/)
    expect((await app.request('/api/notebooks/other/books/the-book/cards')).status).toBe(404)
    expect((await app.request('/api/notebooks/default/books/nope/cards')).status).toBe(404)
  })

  it('serves a book with its chapters, lists it as a source and deletes its folder on remove', async () => {
    const dataDir = await tempDir('corvus-books-')
    const booksDir = join(dataDir, 'books')
    const text =
      '# Chapter 6: Files\n\nIntro.\n\n## Disks\n\nPlatters.\n\n## Structure\n\nGroups.\n'
    const built = buildBook({
      chapter: '06',
      transcription: {
        chapterFile: '06-files.md',
        text,
        bytes: Buffer.from(text),
        figures: [{ name: 'figure-6-1.png', data: Buffer.from([0x89, 0x50, 0]) }],
      },
      title: 'A Book',
      author: 'An Author',
      origin: { kind: 'transcription', folder: null },
    })
    expect(built.errors).toEqual([])
    const root = await writeBook(booksDir, 'the-book', built.files)
    const startedWatchers: string[] = []
    const { db, app } = createTestApp({
      startWatcher: async (id) => {
        startedWatchers.push(id)
      },
      booksDir,
    })
    await indexSource(
      db,
      await addSource(db, { id: 'the-book', notebookId: 'default', kind: 'book', rootPath: root }),
    )

    const res = await app.request('/api/notebooks/default/books/the-book')
    expect(res.status).toBe(200)
    const book = (await res.json()) as BookDto
    expect(book.title).toBe('A Book')
    expect(book.chapters[0]?.sections.map((s) => s.file)).toEqual([
      'ch06/01-disks.md',
      'ch06/02-structure.md',
    ])
    expect((await app.request('/api/notebooks/default/books/nope')).status).toBe(404)
    const figure = await app.request(
      '/api/notebooks/default/books/the-book/assets/ch06/figure-6-1.png',
    )
    expect(figure.status).toBe(200)
    expect(figure.headers.get('content-type')).toBe('image/png')
    expect([...new Uint8Array(await figure.arrayBuffer())]).toEqual([0x89, 0x50, 0])
    for (const bad of ['book.yaml', 'assets/../book.yaml', 'ch06/01-disks.md']) {
      const res = await app.request(`/api/notebooks/default/books/the-book/${bad}`)
      expect(res.status).toBe(404)
    }
    expect((await app.request('/api/notebooks/other/books/the-book')).status).toBe(404)

    const sources = (await (
      await app.request('/api/notebooks/default/sources')
    ).json()) as SourceDto[]
    const dto = sources.find((s) => s.id === 'the-book')
    expect(dto?.kind).toBe('book')
    expect(dto?.book).toEqual({
      title: 'A Book',
      chapters: [{ id: 'ch06', title: 'Chapter 6: Files' }],
    })
    expect(dto?.roles).toEqual([{ glob: 'ch*/*.md', role: 'reference' }])
    expect(dto?.files).toBe(3)

    const del = await app.request('/api/sources/the-book', { method: 'DELETE' })
    expect(del.status).toBe(200)
    expect(existsSync(root)).toBe(false)
    db.close()
  })

  it('serves a book’s original PDF with HTTP Range support and 404s when none exists', async () => {
    const dataDir = await tempDir('corvus-book-pdf-')
    const booksDir = join(dataDir, 'books')
    const folder = join(dataDir, 'job')
    await mkdir(join(folder, 'chapters'), { recursive: true })
    await writeFile(join(folder, 'chapters', '01-intro.md'), '# Chapter 1: Intro\n\nHello.\n')
    const pdfBytes = Buffer.from('%PDF-1.4\n0123456789abcdef\n%%EOF\n')
    const pdfPath = join(folder, 'sample.pdf')
    await writeFile(pdfPath, pdfBytes)

    const { db, app } = createTestApp({ booksDir })
    await addBook(db, {
      id: 'with-pdf',
      notebookId: 'default',
      folder,
      chapter: '01',
      title: 'With PDF',
      booksDir,
      pdf: { file: 'sample.pdf', sha256: 'a'.repeat(64), path: pdfPath },
    })
    await addBook(db, {
      id: 'no-pdf',
      notebookId: 'default',
      folder,
      chapter: '01',
      title: 'No PDF',
      booksDir,
    })

    const url = '/api/notebooks/default/books/with-pdf/pdf'

    const head = await app.request(url, { method: 'HEAD' })
    expect(head.status).toBe(200)
    expect(head.headers.get('content-type')).toBe('application/pdf')
    expect(head.headers.get('accept-ranges')).toBe('bytes')
    expect(head.headers.get('content-length')).toBe(String(pdfBytes.length))
    expect((await head.arrayBuffer()).byteLength).toBe(0)

    const full = await app.request(url)
    expect(full.status).toBe(200)
    expect(full.headers.get('accept-ranges')).toBe('bytes')
    expect(Buffer.from(await full.arrayBuffer())).toEqual(pdfBytes)

    const partial = await app.request(url, { headers: { Range: 'bytes=0-7' } })
    expect(partial.status).toBe(206)
    expect(partial.headers.get('content-range')).toBe(`bytes 0-7/${pdfBytes.length}`)
    expect(partial.headers.get('content-length')).toBe('8')
    expect(Buffer.from(await partial.arrayBuffer()).toString('utf8')).toBe('%PDF-1.4')

    const tailStart = pdfBytes.length - 6
    const tail = await app.request(url, { headers: { Range: `bytes=${tailStart}-` } })
    expect(tail.status).toBe(206)
    expect(tail.headers.get('content-range')).toBe(
      `bytes ${tailStart}-${pdfBytes.length - 1}/${pdfBytes.length}`,
    )
    expect(Buffer.from(await tail.arrayBuffer()).toString('utf8')).toBe('%%EOF\n')

    const badRange = await app.request(url, { headers: { Range: 'bytes=99999-' } })
    expect(badRange.status).toBe(416)
    expect(badRange.headers.get('content-range')).toBe(`bytes */${pdfBytes.length}`)

    expect((await app.request('/api/notebooks/default/books/no-pdf/pdf')).status).toBe(404)
    expect((await app.request('/api/notebooks/default/books/missing/pdf')).status).toBe(404)
    db.close()
  })
})

describe('GET /api/notebooks/:id/activity', () => {
  it('buckets study on the zone the browser sends, and on this machine without one', async () => {
    const { db, app } = createTestApp()
    const deck = saveArtifact(db, {
      kind: 'flashcards',
      title: 'Deck',
      scope: { query: 'x' },
      model: 'm',
      notebookId: 'default',
      threadId: null,
      provenance: [],
      payload: { cards: [{ front: 'F', back: 'B', citations: ['s:f.md#L1-2'] }] },
    })
    const at = new Date(Date.now() - 60_000)
    db.prepare(
      `INSERT INTO flashcard_reviews (id, artifact_id, card_index, rating, reviewed_at)
       VALUES ('r1', ?, 0, 'good', ?)`,
    ).run(deck, at.toISOString())

    const res = await app.request('/api/notebooks/default/activity?tz=Asia/Tokyo')
    expect(res.status).toBe(200)
    const body = (await res.json()) as StudyActivityDto
    const tokyoDay = at.toLocaleDateString('en-CA', { timeZone: 'Asia/Tokyo' })
    expect(body.days.find((d) => d.cards > 0)?.date).toBe(tokyoDay)
    expect(body.lastStudied).toBe(tokyoDay)
    expect(body.streak).toBe(1)

    const local = (await (
      await app.request('/api/notebooks/default/activity?tz=Not/AZone')
    ).json()) as StudyActivityDto
    expect(local.lastStudied).toBe(at.toLocaleDateString('en-CA'))

    expect((await app.request('/api/notebooks/nope/activity')).status).toBe(404)
    db.close()
  })

  it("opens one day with the book's section titles, and refuses a date that isn't one", async () => {
    const dataDir = await tempDir('corvus-activity-day-')
    const booksDir = join(dataDir, 'books')
    const text = '# Chapter 6: Files\n\nIntro.\n\n## Disks\n\nPlatters.\n'
    const built = buildBook({
      chapter: '06',
      transcription: { chapterFile: '06-files.md', text, bytes: Buffer.from(text), figures: [] },
      title: 'A Book',
      author: 'An Author',
      origin: { kind: 'transcription', folder: null },
    })
    const root = await writeBook(booksDir, 'the-book', built.files)
    const { db, app } = createTestApp({ booksDir })
    await addSource(db, { id: 'the-book', notebookId: 'default', kind: 'book', rootPath: root })
    const at = '2026-12-13T20:00:00.000Z'
    db.prepare(
      `INSERT INTO section_recalls (id, notebook_id, book_id, chapter, file, outcome, recalled_at)
       VALUES ('c1', 'default', 'the-book', '06', 'ch06/01-disks.md', 'partial', ?),
              ('c2', 'default', 'the-book', '06', 'ch06/09-gone.md', 'shaky', ?)`,
    ).run(at, at)

    const res = await app.request(
      '/api/notebooks/default/activity/2026-12-13?tz=America/Los_Angeles',
    )
    expect(res.status).toBe(200)
    const body = (await res.json()) as ActivityDayDetailDto
    expect(body.recalls).toEqual([
      {
        bookId: 'the-book',
        bookTitle: 'A Book',
        chapter: 'ch06',
        file: 'ch06/01-disks.md',
        sectionTitle: 'Disks',
        outcome: 'partial',
      },
      {
        bookId: 'the-book',
        bookTitle: 'A Book',
        chapter: null,
        file: 'ch06/09-gone.md',
        sectionTitle: null,
        outcome: 'shaky',
      },
    ])

    expect((await app.request('/api/notebooks/default/activity/2026-02-30')).status).toBe(400)
    expect((await app.request('/api/notebooks/default/activity/yesterday')).status).toBe(400)
    expect((await app.request('/api/notebooks/nope/activity/2026-12-13')).status).toBe(404)
    db.close()
  })
})
