/**
 * HTTP for the notebook home (M20): the cover image, the cached overview, and the pick-up rows
 * with suggested prompts.
 */
import type { DatabaseSync } from 'node:sqlite'
import { MAX_COVER_BYTES, type NotebookDto } from '@corvus/shared/notebooks'
import { type Context, Hono } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { readCover, removeCover, setCover } from '../notebooks/cover.ts'
import { notebookHome } from '../notebooks/home.ts'
import { getNotebook } from '../notebooks/notebooks.ts'
import type { OverviewService } from '../notebooks/overview.ts'

export function notebookHomeRoutes(deps: {
  db: DatabaseSync
  /** Where covers are kept; without it, covers can't be set. */
  notebooksDir?: string
  overview: OverviewService
  /** The notebook's DTO, returned after a cover change. */
  notebookDto: (id: string) => NotebookDto
}): Hono {
  const app = new Hono()

  function notebookId(c: Context): string | null {
    const id = c.req.param('notebookId') ?? ''
    return getNotebook(deps.db, id) ? id : null
  }

  function unknown(c: Context) {
    return c.json({ error: `Notebook not found: ${c.req.param('notebookId') ?? ''}` }, 404)
  }

  // The image is the request body.
  app.post(
    '/api/notebooks/:notebookId/cover',
    bodyLimit({
      maxSize: MAX_COVER_BYTES,
      onError: (c) =>
        c.json({ error: `A cover can be at most ${MAX_COVER_BYTES / 1024 / 1024} MB` }, 413),
    }),
    async (c) => {
      const id = notebookId(c)
      if (!id) return unknown(c)
      if (!deps.notebooksDir) return c.json({ error: 'Covers are not set up on this server' }, 503)
      const bytes = new Uint8Array(await c.req.arrayBuffer())
      try {
        await setCover(deps.db, deps.notebooksDir, id, bytes)
      } catch (err) {
        return c.json({ error: err instanceof Error ? err.message : String(err) }, 400)
      }
      return c.json(deps.notebookDto(id))
    },
  )

  app.get('/api/notebooks/:notebookId/cover', async (c) => {
    const id = notebookId(c)
    if (!id) return unknown(c)
    const cover = deps.notebooksDir ? await readCover(deps.db, deps.notebooksDir, id) : null
    if (!cover) return c.json({ error: 'This notebook has no cover' }, 404)
    // The URL carries the cover's version, so a cached copy is never out of date.
    const cache = c.req.query('v') ? 'private, max-age=31536000, immutable' : 'no-cache'
    return c.body(Buffer.from(cover.bytes), 200, {
      'Content-Type': cover.mediaType,
      'Cache-Control': cache,
      'X-Content-Type-Options': 'nosniff',
    })
  })

  app.delete('/api/notebooks/:notebookId/cover', async (c) => {
    const id = notebookId(c)
    if (!id) return unknown(c)
    if (deps.notebooksDir) await removeCover(deps.db, deps.notebooksDir, id)
    return c.json(deps.notebookDto(id))
  })

  app.get('/api/notebooks/:notebookId/overview', async (c) => {
    const id = notebookId(c)
    if (!id) return unknown(c)
    return c.json(await deps.overview.get(id))
  })

  app.post('/api/notebooks/:notebookId/overview/refresh', async (c) => {
    const id = notebookId(c)
    if (!id) return unknown(c)
    return c.json(await deps.overview.refresh(id), 202)
  })

  app.get('/api/notebooks/:notebookId/home', async (c) => {
    const id = notebookId(c)
    if (!id) return unknown(c)
    return c.json(await notebookHome(deps.db, id))
  })

  return app
}
