import type { DatabaseSync } from 'node:sqlite'
import type { SourceDto, SourceEditDetailDto, SourceEditDto } from '@corvus/shared/sources'
import { Hono } from 'hono'
import { z } from 'zod'
import { getThread } from '../chat/threads.ts'
import { getSource, loadSource, type SourceRecord, setSourceReadOnly } from '../registry.ts'
import {
  getSourceEdit,
  listThreadEdits,
  type SourceEdit,
  SourceEditError,
  undoSourceEdit,
} from '../source-edits.ts'

const UpdateSourceSchema = z.object({ editable: z.boolean() }).strict()

function toDto(edit: SourceEdit): SourceEditDto {
  return {
    id: edit.id,
    sourceId: edit.sourceId,
    path: edit.path,
    created: edit.before === null,
    added: edit.added,
    removed: edit.removed,
    createdAt: edit.createdAt,
    undoneAt: edit.undoneAt,
  }
}

/** Turning the agent's edits on or off, and the edits it made: listed, diffed and undone. */
export function sourceEditRoutes(deps: {
  db: DatabaseSync
  buildSourceDto: (record: SourceRecord) => Promise<SourceDto>
}): Hono {
  const app = new Hono()

  app.patch('/api/sources/:id', async (c) => {
    const id = c.req.param('id')
    if (!getSource(deps.db, id)) return c.json({ error: `Unknown source: ${id}` }, 404)
    const parsed = UpdateSourceSchema.safeParse(await c.req.json().catch(() => null))
    if (!parsed.success) {
      return c.json({ error: parsed.error.issues[0]?.message ?? 'Invalid request body' }, 400)
    }
    try {
      const record = setSourceReadOnly(deps.db, id, !parsed.data.editable)
      return c.json(await deps.buildSourceDto(record))
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : String(err) }, 400)
    }
  })

  app.get('/api/threads/:id/source-edits', (c) => {
    const id = c.req.param('id')
    if (!getThread(deps.db, id)) return c.json({ error: `Thread not found: ${id}` }, 404)
    const edits: SourceEditDto[] = listThreadEdits(deps.db, id).map(toDto)
    return c.json(edits)
  })

  app.get('/api/source-edits/:id', (c) => {
    const edit = getSourceEdit(deps.db, c.req.param('id'))
    if (!edit) return c.json({ error: 'Unknown edit' }, 404)
    const detail: SourceEditDetailDto = { ...toDto(edit), before: edit.before, after: edit.after }
    return c.json(detail)
  })

  app.post('/api/source-edits/:id/undo', async (c) => {
    try {
      const edit = await undoSourceEdit(deps.db, c.req.param('id'), (id) => loadSource(deps.db, id))
      return c.json(toDto(edit))
    } catch (err) {
      if (err instanceof SourceEditError) return c.json({ error: err.message }, err.status)
      return c.json({ error: err instanceof Error ? err.message : String(err) }, 500)
    }
  })

  return app
}
