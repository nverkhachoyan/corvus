import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { BookDto } from '@corvus/shared'
import type { IngestAddResult, IngestJobDto } from '@corvus/shared/ingest'
import { afterEach, describe, expect, it } from 'vitest'
import { FAKE_EXTRACTOR } from '../ingest.fixtures.ts'
import { createIngestRunner } from '../ingest.ts'
import { openMemoryDb } from '../store/index.ts'
import { createApp } from './app.ts'

const dirs: string[] = []
afterEach(async () => {
  delete process.env.FAKE_HANG
  await Promise.all(dirs.splice(0).map((d) => rm(d, { recursive: true, force: true })))
})

async function setup() {
  const root = await mkdtemp(join(tmpdir(), 'corvus-ingest-http-'))
  dirs.push(root)
  const script = join(root, 'fake-extract.cjs')
  await writeFile(script, FAKE_EXTRACTOR)
  const dataDir = join(root, 'data')
  await mkdir(dataDir)
  const extractor = { file: process.execPath, args: [script] }
  const db = openMemoryDb()
  const runner = createIngestRunner({ db, dataDir, providers: [], extractor })
  const app = createApp({
    db,
    providers: [],
    watchers: new Map(),
    startWatcher: async () => {},
    uploadsDir: join(dataDir, 'uploads'),
    booksDir: join(dataDir, 'books'),
    ingest: { dataDir, runner, extractor },
  })
  const json = (body: unknown) => ({
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  return { app, runner, json }
}

const CHAPTERS = [
  { number: '01', title: 'One', first: 2, last: 4 },
  { number: '02', title: 'Two', first: 5, last: 9 },
]

describe('ingest HTTP (ADR-0018)', () => {
  it('uploads, extracts, adds to a new notebook, and re-extracts a chapter', async () => {
    const { app, runner, json } = await setup()
    const refused = await app.request('/api/ingest?name=a.pdf', { method: 'POST', body: 'hello' })
    expect(refused.status).toBe(400)
    expect(await refused.json()).toEqual({ error: 'Not a PDF: a.pdf' })

    // The API's general body limit leaves PDF uploads to their own, larger one.
    const big = await app.request('/api/ingest?name=big.pdf', {
      method: 'POST',
      body: 'x'.repeat(5 * 1024 * 1024),
    })
    expect(big.status).toBe(400)
    expect(await big.json()).toEqual({ error: 'Not a PDF: big.pdf' })

    const up = await app.request('/api/ingest?name=Kafka.pdf', {
      method: 'POST',
      headers: { 'Content-Type': 'application/pdf' },
      body: '%PDF-1.7\n',
    })
    expect(up.status).toBe(201)
    const job = (await up.json()) as IngestJobDto
    expect(job).toMatchObject({ file: 'Kafka.pdf', status: 'ready', pageCount: 10 })
    expect(((await (await app.request('/api/ingest')).json()) as IngestJobDto[]).length).toBe(1)

    const page = await app.request(`/api/ingest/${job.id}/pages/3`)
    expect(page.headers.get('Content-Type')).toBe('image/png')

    const bad = await app.request(
      `/api/ingest/${job.id}/extract`,
      json({ chapters: [{ number: '01', title: '', first: 3, last: 2 }], agent: null }),
    )
    expect(bad.status).toBe(400)
    const started = await app.request(
      `/api/ingest/${job.id}/extract`,
      json({ chapters: CHAPTERS, agent: null }),
    )
    expect(started.status).toBe(202)
    await runner.idle()
    const done = (await (await app.request(`/api/ingest/${job.id}`)).json()) as IngestJobDto
    expect(done).toMatchObject({ status: 'extracted', extracted: CHAPTERS, progress: null })

    const added = await app.request(
      `/api/ingest/${job.id}/add`,
      json({ bookId: 'kafka', title: 'K', author: 'F. K.', notebookName: 'Novels' }),
    )
    expect(added.status).toBe(201)
    expect((await added.json()) as IngestAddResult).toEqual({
      notebookId: 'novels',
      bookId: 'kafka',
      chapters: ['ch01', 'ch02'],
      flags: 0,
    })
    expect((await app.request(`/api/ingest/${job.id}`)).status).toBe(404)
    const book = (await (await app.request('/api/notebooks/novels/books/kafka')).json()) as BookDto
    expect(book.fromPdf).toBe(true)

    const again = await app.request('/api/notebooks/novels/books/kafka/chapters/ch01/reextract', {
      method: 'POST',
    })
    expect(again.status).toBe(201)
    expect((await again.json()) as IngestJobDto).toMatchObject({
      chapters: [{ number: '01', title: 'One', first: 2, last: 4 }],
      target: { book: 'kafka', chapter: '01', notebookId: 'novels' },
    })
    expect(
      (
        await app.request('/api/notebooks/default/books/kafka/chapters/ch01/reextract', {
          method: 'POST',
        })
      ).status,
    ).toBe(404)
  })

  it('refuses a second job while one runs, and cancels and deletes', async () => {
    const { app, json } = await setup()
    const upload = async () =>
      (await (
        await app.request('/api/ingest?name=x.pdf', { method: 'POST', body: '%PDF-' })
      ).json()) as IngestJobDto
    const a = await upload()
    const b = await upload()
    process.env.FAKE_HANG = '1'
    await app.request(`/api/ingest/${a.id}/extract`, json({ chapters: CHAPTERS, agent: null }))
    const running = (await (await app.request(`/api/ingest/${a.id}`)).json()) as IngestJobDto
    expect(running).toMatchObject({ status: 'extracting', progress: { phase: 'pages', total: 8 } })
    const busy = await app.request(
      `/api/ingest/${b.id}/extract`,
      json({ chapters: CHAPTERS, agent: null }),
    )
    expect(busy.status).toBe(409)
    expect(await busy.json()).toMatchObject({ jobId: a.id })
    const cancelled = await app.request(`/api/ingest/${a.id}/cancel`, { method: 'POST' })
    expect(await cancelled.json()).toMatchObject({ status: 'failed', error: 'Cancelled' })
    expect((await app.request(`/api/ingest/${a.id}`, { method: 'DELETE' })).status).toBe(200)
    expect((await app.request(`/api/ingest/${a.id}`)).status).toBe(404)
    const agent = await app.request(
      `/api/ingest/${b.id}/extract`,
      json({ chapters: CHAPTERS, agent: { provider: 'nobody', model: null, pages: 'flagged' } }),
    )
    expect(await agent.json()).toEqual({ error: "nobody can't take page images" })
  })
})
