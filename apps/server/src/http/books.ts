import type { DatabaseSync } from 'node:sqlite'
import type { PassageCardDto } from '@corvus/shared/artifacts'
import type {
  AsideDto,
  BookDto,
  BookTermDto,
  CreateAsideResponse,
  DueRecallsResponse,
  DueTermsResponse,
  ReadingPlanDto,
  ReadingProgressDto,
  SectionRecallDto,
  SectionWarmupDto,
} from '@corvus/shared/books'
import { studyNotesFileName } from '@corvus/shared/books'
import {
  type ActivityDayDetailDto,
  isActivityDate,
  type StudyActivityDto,
} from '@corvus/shared/study-activity'
import { type Context, Hono } from 'hono'
import { z } from 'zod'
import { bookPassageCards } from '../artifacts/passage-cards.ts'
import { bookProgress, saveProgress } from '../books/annotations.ts'
import { createAside, listAsides, removeAside } from '../books/asides.ts'
import { BOOK_META_FILE, bookBlocks, parseBookMeta, readBook } from '../books/meta.ts'
import {
  clearReadingPlan,
  finishByProblem,
  isCalendarDate,
  notebookPlans,
  type PlanDay,
  planDayIn,
  setReadingPlan,
} from '../books/plans.ts'
import { bookRecalls, notebookDueRecalls } from '../books/recalls.ts'
import { bookStudyNotes } from '../books/study-notes.ts'
import { bookTerms, notebookDueTerms, removeTerm } from '../books/terms.ts'
import { bookWarmups } from '../books/warmups.ts'
import { knownTimeZone } from '../learner-time.ts'
import { getSource, loadSource } from '../registry.ts'
import {
  type ExtractorCommand,
  readBookFigure,
  readBookPdf,
  readBookPdfRange,
  renderBookPage,
  statBookPdf,
} from '../sources/books.ts'
import { studyActivity, studyDay } from '../study-activity.ts'
import { readBody, routeNotebook, unknownNotebook } from './helpers.ts'
import { parseByteRange } from './range.ts'

const CreateAsideSchema = z.object({
  at: z.string().trim().min(1).max(500),
  title: z.string().trim().min(1).max(200),
  body: z.string().trim().min(1).max(20_000),
  kind: z.enum(['explain', 'update']).optional(),
  explorerId: z.string().min(1).nullish(),
  sourceThreadId: z.string().min(1).nullish(),
})

const SaveProgressSchema = z.object({
  file: z.string().min(1).max(500),
  scrollY: z.number().min(0).max(10_000_000).optional(),
  block: z
    .string()
    .regex(/^b[0-9a-f]{6,}$/)
    .nullish(),
})

const SetPlanSchema = z.object({ finishBy: z.string().min(1).max(20) })

/** The learner's day from ?day=YYYY-MM-DD&since=<ISO>, else this machine's. */
function requestDay(c: Context): PlanDay | null {
  const date = c.req.query('day')
  const since = c.req.query('since')
  if (date === undefined && since === undefined) return planDayIn(new Date(), null)
  const sinceMs = Date.parse(since ?? '')
  if (!date || !isCalendarDate(date) || Number.isNaN(sinceMs)) return null
  return { date, since: new Date(sinceMs) }
}

export function bookRoutes(deps: { db: DatabaseSync; extractor?: ExtractorCommand }): Hono {
  const app = new Hono()

  app.get('/api/notebooks/:notebookId/books/:id', async (c) => {
    const notebook = routeNotebook(deps.db, c)
    if (!notebook) return unknownNotebook(c)
    const id = c.req.param('id')
    const record = getSource(deps.db, id)
    if (record?.kind !== 'book' || record.notebookId !== notebook.id) {
      return c.json({ error: `Unknown book: ${id}` }, 404)
    }
    try {
      const book: BookDto = await readBook(await loadSource(deps.db, id))
      return c.json(book)
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : String(err) }, 500)
    }
  })

  app.get('/api/notebooks/:notebookId/books/:id/asides', async (c) => {
    const notebook = routeNotebook(deps.db, c)
    if (!notebook) return unknownNotebook(c)
    const id = c.req.param('id')
    const record = getSource(deps.db, id)
    if (record?.kind !== 'book' || record.notebookId !== notebook.id) {
      return c.json({ error: `Unknown book: ${id}` }, 404)
    }
    try {
      const asides: AsideDto[] = await listAsides(deps.db, id, c.req.query('chapter') || undefined)
      return c.json(asides)
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : String(err) }, 500)
    }
  })

  app.post('/api/notebooks/:notebookId/books/:id/asides', async (c) => {
    const notebook = routeNotebook(deps.db, c)
    if (!notebook) return unknownNotebook(c)
    const id = c.req.param('id')
    const record = getSource(deps.db, id)
    if (record?.kind !== 'book' || record.notebookId !== notebook.id) {
      return c.json({ error: `Unknown book: ${id}` }, 404)
    }
    let body: unknown
    try {
      body = await c.req.json()
    } catch {
      return c.json({ error: 'Invalid JSON body' }, 400)
    }
    const parsed = CreateAsideSchema.safeParse(body)
    if (!parsed.success) {
      return c.json({ error: parsed.error.issues[0]?.message ?? 'Invalid body' }, 400)
    }
    try {
      const created: CreateAsideResponse = await createAside(deps.db, id, {
        ...parsed.data,
        by: 'corvus',
      })
      return c.json(created, 201)
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : String(err) }, 400)
    }
  })

  app.get('/api/notebooks/:notebookId/books/:id/progress', (c) => {
    const notebook = routeNotebook(deps.db, c)
    if (!notebook) return unknownNotebook(c)
    const id = c.req.param('id')
    const record = getSource(deps.db, id)
    if (record?.kind !== 'book' || record.notebookId !== notebook.id) {
      return c.json({ error: `Unknown book: ${id}` }, 404)
    }
    const progress: ReadingProgressDto[] = bookProgress(deps.db, id)
    return c.json(progress)
  })

  app.get('/api/notebooks/:notebookId/recalls/due', async (c) => {
    const notebook = routeNotebook(deps.db, c)
    if (!notebook) return unknownNotebook(c)
    const due: DueRecallsResponse = await notebookDueRecalls(deps.db, notebook.id, new Date())
    return c.json(due)
  })

  app.get('/api/notebooks/:notebookId/terms/due', async (c) => {
    const notebook = routeNotebook(deps.db, c)
    if (!notebook) return unknownNotebook(c)
    const due: DueTermsResponse = await notebookDueTerms(deps.db, notebook.id, new Date())
    return c.json(due)
  })

  app.get('/api/notebooks/:notebookId/activity', (c) => {
    const notebook = routeNotebook(deps.db, c)
    if (!notebook) return unknownNotebook(c)
    const zone = knownTimeZone(c.req.query('tz'))
    const activity: StudyActivityDto = studyActivity(deps.db, notebook.id, new Date(), zone)
    return c.json(activity)
  })

  app.get('/api/notebooks/:notebookId/activity/:date', async (c) => {
    const notebook = routeNotebook(deps.db, c)
    if (!notebook) return unknownNotebook(c)
    const date = c.req.param('date')
    if (!isActivityDate(date)) {
      return c.json({ error: 'Expected a date like 2026-12-15' }, 400)
    }
    const zone = knownTimeZone(c.req.query('tz'))
    const day: ActivityDayDetailDto = await studyDay(deps.db, notebook.id, date, zone)
    return c.json(day)
  })

  app.get('/api/notebooks/:notebookId/plans', async (c) => {
    const notebook = routeNotebook(deps.db, c)
    if (!notebook) return unknownNotebook(c)
    const day = requestDay(c)
    if (!day) return c.json({ error: 'day must be YYYY-MM-DD and since a time' }, 400)
    const plans: ReadingPlanDto[] = await notebookPlans(deps.db, notebook.id, day)
    return c.json(plans)
  })

  app.put('/api/notebooks/:notebookId/books/:id/plan', async (c) => {
    const notebook = routeNotebook(deps.db, c)
    if (!notebook) return unknownNotebook(c)
    const id = c.req.param('id')
    const record = getSource(deps.db, id)
    if (record?.kind !== 'book' || record.notebookId !== notebook.id) {
      return c.json({ error: `Unknown book: ${id}` }, 404)
    }
    const parsed = SetPlanSchema.safeParse(await readBody(c))
    if (!parsed.success) return c.json({ error: 'finishBy is required' }, 400)
    const day = requestDay(c)
    if (!day) return c.json({ error: 'day must be YYYY-MM-DD and since a time' }, 400)
    const problem = finishByProblem(parsed.data.finishBy, day.date)
    if (problem) return c.json({ error: problem }, 400)
    setReadingPlan(deps.db, { notebookId: notebook.id, bookId: id, finishBy: parsed.data.finishBy })
    return c.json({ bookId: id, finishBy: parsed.data.finishBy })
  })

  app.delete('/api/notebooks/:notebookId/books/:id/plan', (c) => {
    const notebook = routeNotebook(deps.db, c)
    if (!notebook) return unknownNotebook(c)
    const id = c.req.param('id')
    const record = getSource(deps.db, id)
    if (record?.kind !== 'book' || record.notebookId !== notebook.id) {
      return c.json({ error: `Unknown book: ${id}` }, 404)
    }
    clearReadingPlan(deps.db, id)
    return c.json({ ok: true })
  })

  app.get('/api/notebooks/:notebookId/books/:id/recalls', (c) => {
    const notebook = routeNotebook(deps.db, c)
    if (!notebook) return unknownNotebook(c)
    const id = c.req.param('id')
    const record = getSource(deps.db, id)
    if (record?.kind !== 'book' || record.notebookId !== notebook.id) {
      return c.json({ error: `Unknown book: ${id}` }, 404)
    }
    const recalls: SectionRecallDto[] = bookRecalls(deps.db, id)
    return c.json(recalls)
  })

  app.get('/api/notebooks/:notebookId/books/:id/cards', async (c) => {
    const notebook = routeNotebook(deps.db, c)
    if (!notebook) return unknownNotebook(c)
    const id = c.req.param('id')
    const record = getSource(deps.db, id)
    if (record?.kind !== 'book' || record.notebookId !== notebook.id) {
      return c.json({ error: `Unknown book: ${id}` }, 404)
    }
    try {
      const source = await loadSource(deps.db, id)
      const cards: PassageCardDto[] = await bookPassageCards(deps.db, notebook.id, id, {
        blocks: await bookBlocks(source),
        read: (file) => source.read(file),
      })
      return c.json(cards)
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : String(err) }, 500)
    }
  })

  app.get('/api/notebooks/:notebookId/books/:id/warmups', (c) => {
    const notebook = routeNotebook(deps.db, c)
    if (!notebook) return unknownNotebook(c)
    const id = c.req.param('id')
    const record = getSource(deps.db, id)
    if (record?.kind !== 'book' || record.notebookId !== notebook.id) {
      return c.json({ error: `Unknown book: ${id}` }, 404)
    }
    const warmups: SectionWarmupDto[] = bookWarmups(deps.db, id)
    return c.json(warmups)
  })

  app.get('/api/notebooks/:notebookId/books/:id/terms', (c) => {
    const notebook = routeNotebook(deps.db, c)
    if (!notebook) return unknownNotebook(c)
    const id = c.req.param('id')
    const record = getSource(deps.db, id)
    if (record?.kind !== 'book' || record.notebookId !== notebook.id) {
      return c.json({ error: `Unknown book: ${id}` }, 404)
    }
    const terms: BookTermDto[] = bookTerms(deps.db, id)
    return c.json(terms)
  })

  app.get('/api/notebooks/:notebookId/books/:id/study-notes', async (c) => {
    const notebook = routeNotebook(deps.db, c)
    if (!notebook) return unknownNotebook(c)
    const id = c.req.param('id')
    const record = getSource(deps.db, id)
    if (record?.kind !== 'book' || record.notebookId !== notebook.id) {
      return c.json({ error: `Unknown book: ${id}` }, 404)
    }
    try {
      const book = await readBook(await loadSource(deps.db, id))
      const markdown = await bookStudyNotes(deps.db, notebook.id, id, {
        tag: c.req.query('tag'),
        zone: knownTimeZone(c.req.query('tz')),
      })
      return c.body(markdown, 200, {
        'Content-Type': 'text/markdown; charset=utf-8',
        'Content-Disposition': `attachment; filename="${studyNotesFileName(book.title)}"`,
        'Cache-Control': 'no-store',
      })
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : String(err) }, 500)
    }
  })

  app.delete('/api/notebooks/:notebookId/books/:id/terms/:termId', (c) => {
    const notebook = routeNotebook(deps.db, c)
    if (!notebook) return unknownNotebook(c)
    const id = c.req.param('id')
    const record = getSource(deps.db, id)
    if (record?.kind !== 'book' || record.notebookId !== notebook.id) {
      return c.json({ error: `Unknown book: ${id}` }, 404)
    }
    if (!removeTerm(deps.db, id, c.req.param('termId'))) {
      return c.json({ error: `Key term not found: ${c.req.param('termId')}` }, 404)
    }
    return c.json({ ok: true })
  })

  app.put('/api/notebooks/:notebookId/books/:id/progress/:chapter', async (c) => {
    const notebook = routeNotebook(deps.db, c)
    if (!notebook) return unknownNotebook(c)
    const id = c.req.param('id')
    const record = getSource(deps.db, id)
    if (record?.kind !== 'book' || record.notebookId !== notebook.id) {
      return c.json({ error: `Unknown book: ${id}` }, 404)
    }
    const chapter = c.req.param('chapter')
    const parsed = SaveProgressSchema.safeParse(await readBody(c))
    if (!parsed.success || !parsed.data.file.startsWith(`${chapter}/`)) {
      return c.json(
        { error: parsed.error?.issues[0]?.message ?? 'file is not in that chapter' },
        400,
      )
    }
    let book: BookDto
    try {
      book = await readBook(await loadSource(deps.db, id))
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : String(err) }, 500)
    }
    const known = book.chapters
      .find((ch) => ch.id === chapter)
      ?.sections.some((s) => s.file === parsed.data.file)
    if (!known) return c.json({ error: `Unknown section: ${parsed.data.file}` }, 404)
    const saved: ReadingProgressDto = saveProgress(deps.db, notebook.id, id, chapter, parsed.data)
    return c.json(saved)
  })

  app.delete('/api/asides/:id', (c) => {
    if (!removeAside(deps.db, c.req.param('id'))) {
      return c.json({ error: `Aside not found: ${c.req.param('id')}` }, 404)
    }
    return c.json({ ok: true })
  })

  app.on(['GET', 'HEAD'], '/api/notebooks/:notebookId/books/:id/pdf', async (c) => {
    const notebook = routeNotebook(deps.db, c)
    if (!notebook) return unknownNotebook(c)
    const id = c.req.param('id')
    const record = getSource(deps.db, id)
    if (record?.kind !== 'book' || record.notebookId !== notebook.id) {
      return c.json({ error: `Unknown book: ${id}` }, 404)
    }
    try {
      const meta = parseBookMeta(await (await loadSource(deps.db, id)).read(BOOK_META_FILE))
      const pdfFile = meta.origin?.kind === 'pdf' ? meta.origin.file : null
      if (!pdfFile) return c.json({ error: `No PDF for ${id}` }, 404)
      const { size } = await statBookPdf(record.rootPath, pdfFile)
      const baseHeaders = {
        'Content-Type': 'application/pdf',
        'Accept-Ranges': 'bytes',
        'Cache-Control': 'private, max-age=86400',
      }
      const rangeHeader = c.req.header('range')
      if (rangeHeader) {
        const parsed = parseByteRange(rangeHeader, size)
        if (parsed === 'unsatisfiable') {
          return c.body(null, 416, {
            'Content-Range': `bytes */${size}`,
            'Accept-Ranges': 'bytes',
          })
        }
        if (parsed) {
          const { start, end } = parsed
          const length = end - start + 1
          const headers = {
            ...baseHeaders,
            'Content-Range': `bytes ${start}-${end}/${size}`,
            'Content-Length': String(length),
          }
          if (c.req.method === 'HEAD') return c.body(null, 206, headers)
          const slice = await readBookPdfRange(record.rootPath, pdfFile, start, end)
          return c.body(new Uint8Array(slice), 206, headers)
        }
      }
      const headers = { ...baseHeaders, 'Content-Length': String(size) }
      if (c.req.method === 'HEAD') return c.body(null, 200, headers)
      const data = await readBookPdf(record.rootPath, pdfFile)
      return c.body(new Uint8Array(data), 200, headers)
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : String(err) }, 404)
    }
  })

  app.get('/api/notebooks/:notebookId/books/:id/pages/:page', async (c) => {
    const notebook = routeNotebook(deps.db, c)
    if (!notebook) return unknownNotebook(c)
    const id = c.req.param('id')
    const record = getSource(deps.db, id)
    if (record?.kind !== 'book' || record.notebookId !== notebook.id) {
      return c.json({ error: `Unknown book: ${id}` }, 404)
    }
    const page = Number(c.req.param('page').replace(/\.png$/, ''))
    try {
      const meta = parseBookMeta(await (await loadSource(deps.db, id)).read(BOOK_META_FILE))
      const pdfFile = meta.origin?.kind === 'pdf' ? meta.origin.file : null
      if (!pdfFile) return c.json({ error: `No page ${page} in ${id}` }, 404)
      const image = await renderBookPage(record.rootPath, pdfFile, page, deps.extractor)
      return c.body(new Uint8Array(image), 200, {
        'Content-Type': 'image/png',
        'Cache-Control': 'private, max-age=86400',
      })
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : String(err) }, 404)
    }
  })

  const bookFile = async (c: Context) => {
    const notebook = routeNotebook(deps.db, c)
    if (!notebook) return unknownNotebook(c)
    const id = c.req.param('id') ?? ''
    const record = getSource(deps.db, id)
    if (record?.kind !== 'book' || record.notebookId !== notebook.id) {
      return c.json({ error: `Unknown book: ${id}` }, 404)
    }
    const prefix = `/api/notebooks/${encodeURIComponent(notebook.id)}/books/${encodeURIComponent(id)}/`
    let path: string
    try {
      path = decodeURIComponent(c.req.path.slice(prefix.length))
    } catch {
      return c.json({ error: 'Bad path' }, 400)
    }
    try {
      const figure = await readBookFigure(record.rootPath, path)
      return c.body(new Uint8Array(figure.data), 200, {
        'Content-Type': figure.type,
        'Cache-Control': 'private, max-age=3600',
      })
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : String(err) }, 404)
    }
  }
  app.get('/api/notebooks/:notebookId/books/:id/assets/*', bookFile)
  app.get('/api/notebooks/:notebookId/books/:id/flags/*', bookFile)

  return app
}
