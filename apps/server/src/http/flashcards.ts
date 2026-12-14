import type { DatabaseSync } from 'node:sqlite'
import { FSRS_RATINGS } from '@corvus/shared/artifacts'
import { Hono } from 'hono'
import { z } from 'zod'
import { getDeckProgress } from '../artifacts/deck-stats.ts'
import {
  getNotebookDueQueue,
  ReviewUndoConflictError,
  reviewFlashcard,
  undoFlashcardReview,
} from '../artifacts/fsrs.ts'
import { getArtifact } from '../artifacts/store.ts'
import { getNotebook } from '../notebooks/notebooks.ts'

const ReviewCardSchema = z
  .object({
    rating: z.enum(FSRS_RATINGS),
  })
  .strict()

export function flashcardRoutes(deps: { db: DatabaseSync }): Hono {
  const app = new Hono()

  app.get('/api/notebooks/:notebookId/flashcards/due', (c) => {
    const notebookId = c.req.param('notebookId')
    const notebook = getNotebook(deps.db, notebookId)
    if (!notebook) {
      return c.json({ error: `Notebook not found: ${notebookId}` }, 404)
    }
    const artifactId = c.req.query('artifactId')?.trim() || undefined
    if (artifactId) {
      const artifact = getArtifact(deps.db, artifactId)
      if (!artifact || artifact.notebookId !== notebook.id) {
        return c.json({ error: `Artifact not found: ${artifactId}` }, 404)
      }
      if (artifact.kind !== 'flashcards') {
        return c.json({ error: `Artifact is not a flashcard deck: ${artifactId}` }, 400)
      }
    }
    return c.json(getNotebookDueQueue(deps.db, notebook.id, new Date(), { artifactId }))
  })

  app.get('/api/artifacts/:id/progress', (c) => {
    const id = c.req.param('id')
    const artifact = getArtifact(deps.db, id)
    if (!artifact) {
      return c.json({ error: `Artifact not found: ${id}` }, 404)
    }
    if (artifact.kind !== 'flashcards') {
      return c.json({ error: `Artifact is not a flashcard deck: ${id}` }, 400)
    }
    return c.json(getDeckProgress(deps.db, id, artifact.payload.cards.length))
  })

  app.post('/api/artifacts/:id/cards/:cardIndex/review', async (c) => {
    const id = c.req.param('id')
    const rawIndex = c.req.param('cardIndex')
    if (!/^\d+$/.test(rawIndex)) {
      return c.json({ error: `Invalid card index: ${rawIndex}` }, 400)
    }
    const cardIndex = Number.parseInt(rawIndex, 10)
    const artifact = getArtifact(deps.db, id)
    if (!artifact) {
      return c.json({ error: `Artifact not found: ${id}` }, 404)
    }
    if (artifact.kind !== 'flashcards') {
      return c.json({ error: `Artifact is not a flashcard deck: ${id}` }, 400)
    }
    if (cardIndex < 0 || cardIndex >= artifact.payload.cards.length) {
      return c.json({ error: `Card index out of range: ${cardIndex}` }, 400)
    }

    let body: unknown
    try {
      body = await c.req.json()
    } catch {
      return c.json({ error: 'Invalid JSON body' }, 400)
    }
    const parsed = ReviewCardSchema.safeParse(body)
    if (!parsed.success) {
      return c.json({ error: parsed.error.issues[0]?.message ?? 'Invalid body' }, 400)
    }

    const result = reviewFlashcard(deps.db, id, cardIndex, parsed.data.rating)
    return c.json(result)
  })

  app.delete('/api/artifacts/:id/cards/:cardIndex/reviews/:reviewId', (c) => {
    const id = c.req.param('id')
    const rawIndex = c.req.param('cardIndex')
    if (!/^\d+$/.test(rawIndex)) {
      return c.json({ error: `Invalid card index: ${rawIndex}` }, 400)
    }
    const artifact = getArtifact(deps.db, id)
    if (artifact?.kind !== 'flashcards') {
      return c.json({ error: `Flashcard deck not found: ${id}` }, 404)
    }
    try {
      return c.json(
        undoFlashcardReview(deps.db, id, Number.parseInt(rawIndex, 10), c.req.param('reviewId')),
      )
    } catch (err) {
      if (err instanceof ReviewUndoConflictError) return c.json({ error: err.message }, 409)
      throw err
    }
  })

  return app
}
