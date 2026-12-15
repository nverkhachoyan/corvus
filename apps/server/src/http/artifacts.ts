import type { DatabaseSync } from 'node:sqlite'
import type {
  AddMissedCardsResponse,
  ArtifactDto,
  ArtifactSummaryDto,
  AttemptDto,
  MissedCardsDto,
  ProvenanceDto,
} from '@corvus/shared/artifacts'
import { QUIZ_CONFIDENCE } from '@corvus/shared/artifacts'
import type { ExplorerSummaryDto } from '@corvus/shared/explorers'
import { Hono } from 'hono'
import { z } from 'zod'
import { getDeckDueSummary, getNotebookDeckDueSummaries } from '../artifacts/fsrs.ts'
import { addMissedCards, getMissedCards } from '../artifacts/missed-cards.ts'
import { addAttempt, deleteArtifact, getArtifact, listArtifacts } from '../artifacts/store.ts'
import {
  deleteExplorer,
  getExplorer,
  listExplorers,
  MAX_EXPLORER_STATE,
  saveExplorerState,
} from '../explorers.ts'
import { resolveLiveVersions, routeNotebook, unknownNotebook } from './helpers.ts'

const SubmitAttemptSchema = z.object({
  answers: z.array(z.number().int().min(0).nullable()),
  confidence: z.array(z.enum(QUIZ_CONFIDENCE).nullable()).optional(),
  typed: z.array(z.string().nullable()).optional(),
})

const AddMissedCardsSchema = z.object({
  questions: z.array(z.number().int().min(0)).min(1).max(100),
})

export function artifactRoutes(deps: { db: DatabaseSync }): Hono {
  const app = new Hono()

  app.get('/api/explorers/:id', (c) => {
    const explorer = getExplorer(deps.db, c.req.param('id'))
    if (!explorer) {
      return c.json({ error: `Explorer not found: ${c.req.param('id')}` }, 404)
    }
    return c.json(explorer)
  })

  app.get('/api/notebooks/:notebookId/explorers', (c) => {
    const notebook = routeNotebook(deps.db, c)
    if (!notebook) return unknownNotebook(c)
    const explorers: ExplorerSummaryDto[] = listExplorers(deps.db, notebook.id)
    return c.json(explorers)
  })

  app.delete('/api/explorers/:id', (c) => {
    if (!deleteExplorer(deps.db, c.req.param('id'))) {
      return c.json({ error: `Explorer not found: ${c.req.param('id')}` }, 404)
    }
    return c.json({ ok: true })
  })

  app.put('/api/explorers/:id/state', async (c) => {
    const id = c.req.param('id')
    const text = await c.req.text()
    if (Buffer.byteLength(text, 'utf8') > MAX_EXPLORER_STATE + 64) {
      return c.json({ error: `State is larger than ${MAX_EXPLORER_STATE / 1024} KB` }, 413)
    }
    let body: unknown
    try {
      body = JSON.parse(text)
    } catch {
      return c.json({ error: 'Invalid JSON body' }, 400)
    }
    if (typeof body !== 'object' || body === null || !('state' in body)) {
      return c.json({ error: 'Expected {state}' }, 400)
    }
    try {
      if (!saveExplorerState(deps.db, id, body.state)) {
        return c.json({ error: `Explorer not found: ${id}` }, 404)
      }
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : String(err) }, 413)
    }
    return c.json({ ok: true })
  })

  app.get('/api/notebooks/:notebookId/artifacts', async (c) => {
    const notebook = routeNotebook(deps.db, c)
    if (!notebook) return unknownNotebook(c)
    const artifacts = listArtifacts(deps.db, notebook.id)
    if (artifacts.length === 0) return c.json(artifacts)

    const rawProvRows = deps.db
      .prepare(
        `SELECT p.artifact_id, p.source_id, p.path, p.version FROM provenance p
         JOIN artifacts a ON a.id = p.artifact_id WHERE a.notebook_id = ?`,
      )
      .all(notebook.id)
    const provRows: { artifactId: string; sourceId: string; path: string; version: string }[] = []
    for (const row of rawProvRows) {
      if (
        typeof row === 'object' &&
        row !== null &&
        'artifact_id' in row &&
        'source_id' in row &&
        'path' in row &&
        'version' in row
      ) {
        provRows.push({
          artifactId: String(row.artifact_id),
          sourceId: String(row.source_id),
          path: String(row.path),
          version: String(row.version),
        })
      }
    }

    const liveVersions = await resolveLiveVersions(
      deps.db,
      provRows.map((row) => ({ sourceId: row.sourceId, path: row.path })),
    )

    const staleByArtifact = new Map<string, number>()
    for (const row of provRows) {
      const live = liveVersions.get(`${row.sourceId}:${row.path}`) ?? null
      if (live === null || live !== row.version) {
        staleByArtifact.set(row.artifactId, (staleByArtifact.get(row.artifactId) ?? 0) + 1)
      }
    }

    const dueSummaries = getNotebookDeckDueSummaries(deps.db, notebook.id)

    const enriched: ArtifactSummaryDto[] = artifacts.map((artifact) => {
      const due = artifact.kind === 'flashcards' ? dueSummaries.get(artifact.id) : undefined
      return {
        ...artifact,
        staleFiles: staleByArtifact.get(artifact.id) ?? 0,
        ...(due ? { dueCount: due.dueCount, nextDueAt: due.nextDueAt } : {}),
      }
    })
    return c.json(enriched)
  })

  app.get('/api/artifacts/:id', async (c) => {
    const artifact = getArtifact(deps.db, c.req.param('id'))
    if (!artifact) {
      return c.json({ error: `Artifact not found: ${c.req.param('id')}` }, 404)
    }
    const liveVersions = await resolveLiveVersions(deps.db, artifact.provenance)
    let staleFiles = 0
    const provenance: ProvenanceDto[] = artifact.provenance.map((p) => {
      const currentVersion = liveVersions.get(`${p.sourceId}:${p.path}`) ?? null
      const missing = currentVersion === null
      const stale = missing || currentVersion !== p.version
      if (stale) staleFiles += 1
      return {
        ...p,
        currentVersion,
        stale,
        missing,
      }
    })
    const due =
      artifact.kind === 'flashcards'
        ? getDeckDueSummary(deps.db, artifact.id, artifact.payload.cards.length)
        : undefined
    const enriched: ArtifactDto = {
      ...artifact,
      staleFiles,
      provenance,
      ...(due ? { dueCount: due.dueCount, nextDueAt: due.nextDueAt } : {}),
    }
    return c.json(enriched)
  })

  app.delete('/api/artifacts/:id', (c) => {
    if (!deleteArtifact(deps.db, c.req.param('id'))) {
      return c.json({ error: `Artifact not found: ${c.req.param('id')}` }, 404)
    }
    return c.json({ ok: true })
  })

  app.post('/api/artifacts/:id/attempts', async (c) => {
    const id = c.req.param('id')
    const artifact = getArtifact(deps.db, id)
    if (!artifact) {
      return c.json({ error: `Artifact not found: ${id}` }, 404)
    }
    let body: unknown
    try {
      body = await c.req.json()
    } catch {
      return c.json({ error: 'Invalid JSON body' }, 400)
    }
    const parsed = SubmitAttemptSchema.safeParse(body)
    if (!parsed.success) {
      return c.json({ error: parsed.error.issues[0]?.message ?? 'Invalid body' }, 400)
    }
    let attempt: AttemptDto
    try {
      attempt = addAttempt(
        deps.db,
        id,
        parsed.data.answers,
        parsed.data.confidence,
        parsed.data.typed,
      )
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : String(err) }, 400)
    }
    return c.json(attempt, 201)
  })

  app.get('/api/artifacts/:id/missed-cards', (c) => {
    const id = c.req.param('id')
    const quiz = getArtifact(deps.db, id)
    if (!quiz) return c.json({ error: `Artifact not found: ${id}` }, 404)
    if (quiz.kind !== 'quiz') return c.json({ error: `${quiz.title} is not a quiz` }, 400)
    const missed: MissedCardsDto = getMissedCards(deps.db, quiz)
    return c.json(missed)
  })

  app.post('/api/artifacts/:id/missed-cards', async (c) => {
    let body: unknown
    try {
      body = await c.req.json()
    } catch {
      return c.json({ error: 'Invalid JSON body' }, 400)
    }
    const parsed = AddMissedCardsSchema.safeParse(body)
    if (!parsed.success) {
      return c.json({ error: parsed.error.issues[0]?.message ?? 'Invalid body' }, 400)
    }
    const result = addMissedCards(deps.db, c.req.param('id'), parsed.data.questions)
    if (!result.ok) return c.json({ error: result.error }, result.status)
    const response: AddMissedCardsResponse = { ...result.missed, added: result.added }
    return c.json(response, result.added > 0 ? 201 : 200)
  })

  return app
}
