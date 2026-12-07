import type { DatabaseSync } from 'node:sqlite'
import {
  EXERCISE_STATUSES,
  MISCONCEPTION_STATUSES,
  STUDY_LOG_KINDS,
  type StudyLogEntryDto,
  type UndoStudyLogResponse,
} from '@corvus/shared/study-log'
import { type Context, Hono } from 'hono'
import { z } from 'zod'
import { createToolContext } from '../agent/tools.ts'
import { getNotebook } from '../notebooks/notebooks.ts'
import {
  deleteStudyLogEntry,
  listStudyLog,
  type StudyLogInput,
  studyLogNotebook,
  undoStudyLogEntry,
  writeStudyLog,
} from '../study-log.ts'

const statusSchema = z.enum([...MISCONCEPTION_STATUSES, ...EXERCISE_STATUSES])
const fieldsSchema = {
  title: z.string().max(1000),
  body: z.string().max(10_000).optional(),
  status: statusSchema.nullish(),
  sourceId: z.string().max(200).nullish(),
  chapter: z.string().max(200).nullish(),
  exercise: z.string().max(200).nullish(),
  refs: z.array(z.string().min(1).max(1000)).max(20).optional(),
}
const CreateSchema = z.object({ kind: z.enum(STUDY_LOG_KINDS), ...fieldsSchema }).strict()
const UpdateSchema = z
  .object({ ...fieldsSchema, title: fieldsSchema.title.optional(), note: z.string().max(1000) })
  .partial()
  .strict()
const QuerySchema = z.object({
  source: z.string().optional(),
  chapter: z.string().optional(),
  kind: z.enum(STUDY_LOG_KINDS).optional(),
  status: statusSchema.optional(),
  q: z.string().optional(),
  dueRecheck: z.string().optional(),
})

function toInput(body: z.infer<typeof UpdateSchema>): StudyLogInput {
  return {
    title: body.title,
    body: body.body,
    status: body.status,
    sourceId: body.sourceId,
    chapter: body.chapter,
    exercise: body.exercise,
    refs: body.refs,
    note: body.note,
  }
}

export function studyLogRoutes(deps: { db: DatabaseSync }): Hono {
  const app = new Hono()

  async function readBody(c: Context): Promise<unknown> {
    try {
      return await c.req.json()
    } catch {
      return undefined
    }
  }

  function badRequest(c: Context, error: z.ZodError | string[]) {
    const message = Array.isArray(error)
      ? error.map((e) => e.replace(/^entries\[\d+\]: /, '')).join('\n')
      : (error.issues[0]?.message ?? 'Invalid body')
    return c.json({ error: message }, 400)
  }

  async function write(notebookId: string, input: StudyLogInput) {
    return writeStudyLog(deps.db, notebookId, [input], {
      loadSource: createToolContext(deps.db, notebookId).loadSource,
      threadId: null,
      requireRefs: false,
      dedupe: false,
    })
  }

  app.get('/api/notebooks/:notebookId/study-log', (c) => {
    const notebookId = c.req.param('notebookId')
    if (!getNotebook(deps.db, notebookId)) {
      return c.json({ error: `Notebook not found: ${notebookId}` }, 404)
    }
    const query = QuerySchema.safeParse(c.req.query())
    if (!query.success) return badRequest(c, query.error)
    const { dueRecheck, ...filters } = query.data
    const entries: StudyLogEntryDto[] = listStudyLog(deps.db, notebookId, {
      ...filters,
      dueRecheck: dueRecheck === '1' || dueRecheck === 'true',
    })
    return c.json(entries)
  })

  app.post('/api/notebooks/:notebookId/study-log', async (c) => {
    const notebookId = c.req.param('notebookId')
    if (!getNotebook(deps.db, notebookId)) {
      return c.json({ error: `Notebook not found: ${notebookId}` }, 404)
    }
    const parsed = CreateSchema.safeParse(await readBody(c))
    if (!parsed.success) return badRequest(c, parsed.error)
    const result = await write(notebookId, { ...toInput(parsed.data), kind: parsed.data.kind })
    if (!result.ok) return badRequest(c, result.errors)
    const created: StudyLogEntryDto | undefined = result.changes[0]?.entry
    return c.json(created, 201)
  })

  app.patch('/api/study-log/:id', async (c) => {
    const id = c.req.param('id')
    const notebookId = studyLogNotebook(deps.db, id)
    if (!notebookId) return c.json({ error: `Study log entry not found: ${id}` }, 404)
    const parsed = UpdateSchema.safeParse(await readBody(c))
    if (!parsed.success) return badRequest(c, parsed.error)
    const result = await write(notebookId, { ...toInput(parsed.data), id })
    if (!result.ok) return badRequest(c, result.errors)
    const updated: StudyLogEntryDto | undefined = result.changes[0]?.entry
    return c.json(updated)
  })

  app.delete('/api/study-log/:id', (c) => {
    const id = c.req.param('id')
    if (!deleteStudyLogEntry(deps.db, id)) {
      return c.json({ error: `Study log entry not found: ${id}` }, 404)
    }
    return c.json({ ok: true })
  })

  app.post('/api/study-log/:id/undo', (c) => {
    const id = c.req.param('id')
    const undone: UndoStudyLogResponse | null = undoStudyLogEntry(deps.db, id)
    if (!undone) return c.json({ error: `Study log entry not found: ${id}` }, 404)
    return c.json(undone)
  })

  return app
}
