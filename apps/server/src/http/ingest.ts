/**
 * HTTP for books from PDFs in the web app: upload a PDF as a job, extract it in the
 * background, watch its progress, review its pages, add it as a book, re-extract a chapter.
 */

import type { DatabaseSync } from 'node:sqlite'
import { type IngestAddResult, type IngestJobDto, MAX_PDF_BYTES } from '@corvus/shared/ingest'
import { Hono } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { z } from 'zod'
import {
  addJobBook,
  createReextractJob,
  IngestBusyError,
  type IngestRunner,
  ingestJobDto,
} from '../ingest/pdf.ts'
import { getNotebook } from '../notebooks/notebooks.ts'
import { getSource } from '../registry.ts'
import {
  createIngestJob,
  type ExtractorCommand,
  type IngestJob,
  jobPageImage,
  listIngestJobs,
  readIngestJob,
  removeIngestJob,
} from '../sources/books.ts'

const chapterSchema = z.object({
  number: z.string(),
  title: z.string(),
  first: z.number(),
  last: z.number(),
})

const extractSchema = z.object({
  chapters: z.array(chapterSchema).max(500),
  agent: z
    .object({
      provider: z.string().min(1),
      model: z.string().nullable(),
      pages: z.enum(['flagged', 'all']),
    })
    .nullable(),
})

const addSchema = z.object({
  bookId: z.string(),
  title: z.string().max(300),
  author: z.string().max(300).optional(),
  notebookId: z.string().optional(),
  notebookName: z.string().max(200).optional(),
})

function message(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}

export function ingestRoutes(deps: {
  db: DatabaseSync
  dataDir: string
  runner: IngestRunner
  uploadsDir: string
  booksDir: string
  extractor?: ExtractorCommand
}): Hono {
  const app = new Hono()
  const { dataDir, runner } = deps
  const dto = (job: IngestJob): IngestJobDto => ingestJobDto(job, runner.progress(job.id))

  /** The job of the route, or null when there's no such job. */
  async function routeJob(id: string): Promise<IngestJob | null> {
    try {
      return await readIngestJob(dataDir, id)
    } catch {
      return null
    }
  }

  // The PDF is the request body; its name is the `name` query parameter.
  app.post(
    '/api/ingest',
    bodyLimit({
      maxSize: MAX_PDF_BYTES,
      onError: (c) =>
        c.json({ error: `A PDF can be at most ${MAX_PDF_BYTES / 1024 / 1024} MB` }, 413),
    }),
    async (c) => {
      const name = c.req.query('name')?.trim() || 'book.pdf'
      const bytes = new Uint8Array(await c.req.arrayBuffer())
      if (bytes.byteLength === 0) return c.json({ error: 'The upload is empty' }, 400)
      try {
        const job = await createIngestJob({ dataDir, name, bytes, extractor: deps.extractor })
        return c.json(dto(job), 201)
      } catch (err) {
        return c.json({ error: message(err) }, 400)
      }
    },
  )

  app.get('/api/ingest', async (c) => {
    const jobs = await listIngestJobs(dataDir)
    return c.json(jobs.map(dto))
  })

  app.get('/api/ingest/:job', async (c) => {
    const job = await routeJob(c.req.param('job'))
    if (!job) return c.json({ error: `Unknown job: ${c.req.param('job')}` }, 404)
    return c.json(dto(job))
  })

  app.post('/api/ingest/:job/extract', async (c) => {
    const job = await routeJob(c.req.param('job'))
    if (!job) return c.json({ error: `Unknown job: ${c.req.param('job')}` }, 404)
    const body = extractSchema.safeParse(await c.req.json().catch(() => null))
    if (!body.success) return c.json({ error: 'Expected {"chapters": [...], "agent": ...}' }, 400)
    try {
      return c.json(dto(await runner.start(job.id, body.data)), 202)
    } catch (err) {
      if (err instanceof IngestBusyError) {
        return c.json({ error: err.message, jobId: err.jobId }, 409)
      }
      return c.json({ error: message(err) }, 400)
    }
  })

  app.post('/api/ingest/:job/cancel', async (c) => {
    const job = await routeJob(c.req.param('job'))
    if (!job) return c.json({ error: `Unknown job: ${c.req.param('job')}` }, 404)
    await runner.cancel(job.id)
    const after = await routeJob(job.id)
    return after ? c.json(dto(after)) : c.json({ error: 'The job is gone' }, 404)
  })

  app.get('/api/ingest/:job/pages/:page', async (c) => {
    const job = await routeJob(c.req.param('job'))
    if (!job) return c.json({ error: `Unknown job: ${c.req.param('job')}` }, 404)
    const page = Number(c.req.param('page').replace(/\.png$/, ''))
    try {
      const image = await jobPageImage(job, page, deps.extractor)
      return c.body(new Uint8Array(image), 200, {
        'Content-Type': 'image/png',
        'Cache-Control': 'private, max-age=86400',
      })
    } catch (err) {
      return c.json({ error: message(err) }, 404)
    }
  })

  app.delete('/api/ingest/:job', async (c) => {
    const job = await routeJob(c.req.param('job'))
    if (!job) return c.json({ error: `Unknown job: ${c.req.param('job')}` }, 404)
    await runner.cancel(job.id)
    await removeIngestJob(dataDir, job.id)
    return c.json({ ok: true })
  })

  app.post('/api/ingest/:job/add', async (c) => {
    const job = await routeJob(c.req.param('job'))
    if (!job) return c.json({ error: `Unknown job: ${c.req.param('job')}` }, 404)
    const body = addSchema.safeParse(await c.req.json().catch(() => null))
    if (!body.success) {
      return c.json({ error: 'Expected {"bookId", "title", "notebookId"?}' }, 400)
    }
    try {
      const result: IngestAddResult = await addJobBook(deps.db, {
        dataDir,
        dirs: { uploadsDir: deps.uploadsDir, booksDir: deps.booksDir },
        jobId: job.id,
        request: body.data,
        runner,
      })
      return c.json(result, 201)
    } catch (err) {
      return c.json({ error: message(err) }, 400)
    }
  })

  app.post('/api/notebooks/:notebookId/books/:id/chapters/:chapter/reextract', async (c) => {
    const notebookId = c.req.param('notebookId')
    if (!getNotebook(deps.db, notebookId)) {
      return c.json({ error: `Unknown notebook: ${notebookId}` }, 404)
    }
    const id = c.req.param('id')
    const record = getSource(deps.db, id)
    if (record?.kind !== 'book' || record.notebookId !== notebookId) {
      return c.json({ error: `Unknown book: ${id}` }, 404)
    }
    try {
      const job = await createReextractJob(deps.db, {
        dataDir,
        bookId: id,
        chapter: c.req.param('chapter'),
        extractor: deps.extractor,
      })
      return c.json(dto(job), 201)
    } catch (err) {
      return c.json({ error: message(err) }, 400)
    }
  })

  return app
}
