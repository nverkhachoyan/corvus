import type { DatabaseSync } from 'node:sqlite'
import type { AnnotationDto, TagCountDto } from '@corvus/shared/books'
import { Hono } from 'hono'
import { z } from 'zod'
import {
  annotationNotebook,
  createAnnotation,
  deleteAnnotation,
  listAnnotations,
  listTags,
  MAX_NOTE_LENGTH,
  MAX_QUOTE_LENGTH,
  updateAnnotation,
} from '../books/annotations.ts'
import { readBody, routeNotebook, unknownNotebook } from './helpers.ts'

const TagsSchema = z.array(z.string().max(80)).max(40)

const CreateAnnotationSchema = z.object({
  sourceId: z.string().min(1),
  block: z.string().regex(/^b[0-9a-f]{6,}$/),
  quote: z
    .string()
    .max(MAX_QUOTE_LENGTH * 2)
    .nullish(),
  tags: TagsSchema.optional(),
  note: z.string().max(MAX_NOTE_LENGTH).optional(),
})

const UpdateAnnotationSchema = z.object({
  quote: z
    .string()
    .max(MAX_QUOTE_LENGTH * 2)
    .nullish(),
  tags: TagsSchema.optional(),
  note: z.string().max(MAX_NOTE_LENGTH).optional(),
})

export function annotationRoutes(deps: { db: DatabaseSync }): Hono {
  const app = new Hono()

  app.get('/api/notebooks/:notebookId/annotations', async (c) => {
    const notebook = routeNotebook(deps.db, c)
    if (!notebook) return unknownNotebook(c)
    const annotations: AnnotationDto[] = await listAnnotations(deps.db, notebook.id, {
      sourceId: c.req.query('source') || undefined,
      chapter: c.req.query('chapter') || undefined,
      path: c.req.query('path') || undefined,
      tag: c.req.query('tag') || undefined,
    })
    return c.json(annotations)
  })

  app.get('/api/notebooks/:notebookId/annotations/tags', (c) => {
    const notebook = routeNotebook(deps.db, c)
    if (!notebook) return unknownNotebook(c)
    const tags: TagCountDto[] = listTags(deps.db, notebook.id)
    return c.json(tags)
  })

  app.post('/api/notebooks/:notebookId/annotations', async (c) => {
    const notebook = routeNotebook(deps.db, c)
    if (!notebook) return unknownNotebook(c)
    const parsed = CreateAnnotationSchema.safeParse(await readBody(c))
    if (!parsed.success) {
      return c.json({ error: parsed.error.issues[0]?.message ?? 'Invalid body' }, 400)
    }
    try {
      const created: AnnotationDto = await createAnnotation(deps.db, notebook.id, parsed.data)
      return c.json(created, 201)
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : String(err) }, 400)
    }
  })

  app.patch('/api/annotations/:id', async (c) => {
    const id = c.req.param('id')
    const notebookId = annotationNotebook(deps.db, id)
    if (!notebookId) return c.json({ error: `Annotation not found: ${id}` }, 404)
    const parsed = UpdateAnnotationSchema.safeParse(await readBody(c))
    if (!parsed.success) {
      return c.json({ error: parsed.error.issues[0]?.message ?? 'Invalid body' }, 400)
    }
    updateAnnotation(deps.db, id, parsed.data)
    const [updated] = await listAnnotations(deps.db, notebookId, { id })
    return c.json(updated)
  })

  app.delete('/api/annotations/:id', (c) => {
    if (!deleteAnnotation(deps.db, c.req.param('id'))) {
      return c.json({ error: `Annotation not found: ${c.req.param('id')}` }, 404)
    }
    return c.json({ ok: true })
  })

  return app
}
