/**
 * HTTP routes for podcast generation, job status/retry/cancel, and Range-aware audio streaming.
 */
import { existsSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import type { DatabaseSync } from 'node:sqlite'
import type { ProvenanceDto } from '@corvus/shared/artifacts'
import {
  type CreatePodcastRequest,
  PODCAST_LENGTHS,
  PODCAST_VOICES,
  type PodcastCapabilityDto,
  type PodcastDto,
  type PodcastOptions,
  type PodcastSummaryDto,
} from '@corvus/shared/podcasts'
import { Hono } from 'hono'
import { z } from 'zod'
import { scopeSchema } from '../generators/schemas.ts'
import { getNotebook } from '../notebooks/notebooks.ts'
import type { PodcastRunner } from '../podcasts/runner.ts'
import {
  createPodcast,
  DEFAULT_SPEAKERS,
  deletePodcast,
  getPodcast,
  isPodcastActive,
  listPodcasts,
  PODCAST_AUDIO_FILENAME,
  type PodcastRow,
  podcastAudioPath,
  podcastTmpDir,
  removePodcastFiles,
  toPodcastDto,
  toPodcastSummaryDto,
  updatePodcast,
} from '../podcasts/store.ts'
import { serveFileWithRange } from './range.ts'

const CreatePodcastSchema = z.object({
  title: z.string().trim().min(1).max(120).optional(),
  scope: scopeSchema,
  length: z.enum(PODCAST_LENGTHS).optional(),
  focus: z.string().trim().max(1000).optional(),
  voices: z.tuple([z.enum(PODCAST_VOICES), z.enum(PODCAST_VOICES)]).optional(),
  threadId: z.string().nullable().optional(),
})

const RetryPodcastSchema = z
  .object({
    regenerateScript: z.boolean().optional(),
  })
  .optional()

export type ResolveLiveVersions = (
  refs: readonly { sourceId: string; path: string }[],
) => Promise<Map<string, string | null>>

export function podcastRoutes(deps: {
  db: DatabaseSync
  notebooksDir?: string
  runner?: PodcastRunner
  capability: () => Promise<PodcastCapabilityDto>
  ttsModel: string
  resolveLiveVersions: ResolveLiveVersions
}): Hono {
  const app = new Hono()

  async function enrichSummary(row: PodcastRow): Promise<PodcastSummaryDto> {
    if (row.provenance.length === 0) return toPodcastSummaryDto(row, 0)
    const live = await deps.resolveLiveVersions(row.provenance)
    let staleFiles = 0
    for (const p of row.provenance) {
      const current = live.get(`${p.sourceId}:${p.path}`) ?? null
      if (current === null || current !== p.version) staleFiles += 1
    }
    return toPodcastSummaryDto(row, staleFiles)
  }

  async function enrichDetail(row: PodcastRow): Promise<PodcastDto> {
    const live =
      row.provenance.length > 0
        ? await deps.resolveLiveVersions(row.provenance)
        : new Map<string, string | null>()
    let staleFiles = 0
    const provenance: ProvenanceDto[] = row.provenance.map((p) => {
      const currentVersion = live.get(`${p.sourceId}:${p.path}`) ?? null
      const missing = currentVersion === null
      const stale = missing || currentVersion !== p.version
      if (stale) staleFiles += 1
      return { ...p, currentVersion, stale, missing }
    })
    return toPodcastDto(row, provenance, staleFiles)
  }

  app.get('/api/notebooks/:notebookId/podcasts', async (c) => {
    const notebookId = c.req.param('notebookId')
    if (!getNotebook(deps.db, notebookId)) {
      return c.json({ error: `Notebook not found: ${notebookId}` }, 404)
    }
    const rows = listPodcasts(deps.db, notebookId)
    const summaries = await Promise.all(rows.map(enrichSummary))
    return c.json(summaries)
  })

  app.post('/api/notebooks/:notebookId/podcasts', async (c) => {
    const notebookId = c.req.param('notebookId')
    if (!getNotebook(deps.db, notebookId)) {
      return c.json({ error: `Notebook not found: ${notebookId}` }, 404)
    }
    if (!deps.notebooksDir || !deps.runner) {
      return c.json({ error: 'Podcast generation is not configured on this server' }, 503)
    }
    const cap = await deps.capability()
    if (!cap.available) {
      return c.json({ error: cap.reason ?? 'Podcast generation is unavailable' }, 503)
    }
    const raw = await c.req.json().catch(() => null)
    const parsed = CreatePodcastSchema.safeParse(raw)
    if (!parsed.success) {
      return c.json({ error: parsed.error.issues[0]?.message ?? 'Invalid podcast request' }, 400)
    }
    const body: CreatePodcastRequest = parsed.data
    const options: PodcastOptions = {
      length: body.length ?? 'standard',
      ...(body.focus ? { focus: body.focus } : {}),
      speakers: body.voices
        ? [
            { speaker: 'Host1', name: DEFAULT_SPEAKERS[0].name, voice: body.voices[0] },
            { speaker: 'Host2', name: DEFAULT_SPEAKERS[1].name, voice: body.voices[1] },
          ]
        : DEFAULT_SPEAKERS,
    }
    const created = createPodcast(deps.db, {
      notebookId,
      threadId: body.threadId ?? null,
      title: body.title ?? 'Audio overview',
      scope: body.scope,
      options,
      ttsModel: deps.ttsModel,
    })
    deps.runner.wake()
    return c.json(await enrichDetail(created), 202)
  })

  app.get('/api/podcasts/:id', async (c) => {
    const row = getPodcast(deps.db, c.req.param('id'))
    if (!row) return c.json({ error: `Podcast not found: ${c.req.param('id')}` }, 404)
    return c.json(await enrichDetail(row))
  })

  app.post('/api/podcasts/:id/cancel', async (c) => {
    const id = c.req.param('id')
    const row = getPodcast(deps.db, id)
    if (!row) return c.json({ error: `Podcast not found: ${id}` }, 404)
    if (deps.runner && isPodcastActive(row.status)) {
      await deps.runner.cancel(id)
    }
    const after = getPodcast(deps.db, id)
    if (!after) return c.json({ error: `Podcast not found: ${id}` }, 404)
    return c.json(await enrichDetail(after))
  })

  app.post('/api/podcasts/:id/retry', async (c) => {
    const id = c.req.param('id')
    const row = getPodcast(deps.db, id)
    if (!row) return c.json({ error: `Podcast not found: ${id}` }, 404)
    if (!deps.notebooksDir || !deps.runner) {
      return c.json({ error: 'Podcast generation is not configured on this server' }, 503)
    }
    const cap = await deps.capability()
    if (!cap.available) {
      return c.json({ error: cap.reason ?? 'Podcast generation is unavailable' }, 503)
    }
    if (isPodcastActive(row.status)) {
      return c.json({ error: 'Podcast is already running' }, 409)
    }
    const raw = await c.req.json().catch(() => ({}))
    const parsed = RetryPodcastSchema.safeParse(raw)
    if (!parsed.success) {
      return c.json({ error: parsed.error.issues[0]?.message ?? 'Invalid retry body' }, 400)
    }
    const regenerateScript = parsed.data?.regenerateScript === true
    if (regenerateScript) {
      await rm(podcastTmpDir(deps.notebooksDir, row.notebookId, row.id), {
        recursive: true,
        force: true,
      }).catch(() => {})
    }
    const updated = updatePodcast(deps.db, id, {
      status: 'queued',
      stageDetail: 'Queued',
      progressDone: 0,
      progressTotal: 0,
      error: null,
      completedAt: null,
      ...(regenerateScript
        ? { script: null, provenance: [], audioFile: null, durationSec: null, bytes: null }
        : {}),
    })
    deps.runner.wake()
    return c.json(await enrichDetail(updated ?? row), 202)
  })

  app.delete('/api/podcasts/:id', async (c) => {
    const id = c.req.param('id')
    const row = getPodcast(deps.db, id)
    if (!row) return c.json({ error: `Podcast not found: ${id}` }, 404)
    if (deps.runner && isPodcastActive(row.status)) {
      await deps.runner.cancel(id)
    }
    deletePodcast(deps.db, id)
    if (deps.notebooksDir) {
      await removePodcastFiles(deps.notebooksDir, row.notebookId, row.id).catch(() => {})
    }
    return c.json({ ok: true })
  })

  app.on(['GET', 'HEAD'], '/api/podcasts/:id/audio', async (c) => {
    const id = c.req.param('id')
    const row = getPodcast(deps.db, id)
    if (!row) return c.json({ error: `Podcast not found: ${id}` }, 404)
    if (!deps.notebooksDir || row.status !== 'ready' || !row.audioFile) {
      return c.json({ error: 'Podcast audio is not ready' }, 404)
    }
    const audioPath = podcastAudioPath(
      deps.notebooksDir,
      row.notebookId,
      row.id,
      PODCAST_AUDIO_FILENAME,
    )
    if (!existsSync(audioPath)) {
      return c.json({ error: 'Podcast audio file missing on disk' }, 404)
    }
    const download = c.req.query('download') === '1'
    const safeName =
      row.title
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '') || 'podcast'
    return serveFileWithRange(c, audioPath, {
      'Content-Type': 'audio/mpeg',
      'Cache-Control': 'private, max-age=3600',
      ...(download ? { 'Content-Disposition': `attachment; filename="${safeName}.mp3"` } : {}),
    })
  })

  return app
}
