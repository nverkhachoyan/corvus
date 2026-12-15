import type { DatabaseSync } from 'node:sqlite'
import type {
  CreateNotebookRequest,
  StatusDto,
  UpdateNotebookRequest,
} from '@corvus/shared/notebooks'
import type { PodcastCapabilityDto } from '@corvus/shared/podcasts'
import type { ProviderDto } from '@corvus/shared/providers'
import type { SettingsDto, UpdateSettingsRequest } from '@corvus/shared/settings'
import { Hono } from 'hono'
import { z } from 'zod'
import { removeNotebookDir } from '../notebooks/cover.ts'
import {
  createNotebook,
  deleteNotebook,
  listNotebooks,
  renameNotebook,
} from '../notebooks/notebooks.ts'
import type { PodcastRunner } from '../podcasts/runner.ts'
import { listSources } from '../registry.ts'
import {
  getBackgroundModel,
  getGlobalDefault,
  getShowThinking,
  ModelChoiceSchema,
  resolveGlobalDefault,
  resolveNotebookDefault,
  setBackgroundModel,
  setGlobalDefault,
  setNotebookDefault,
  setShowThinking,
} from '../settings.ts'
import type { Watcher } from '../watch/watcher.ts'
import {
  buildNotebookDto,
  buildSourceDto,
  routeNotebook,
  SOURCE_ID_RE,
  unknownNotebook,
} from './helpers.ts'
import type { TurnRegistry } from './turns.ts'

const CreateNotebookSchema = z.object({
  name: z.string().trim().min(1, 'A notebook needs a name').max(80, 'Name is too long'),
  id: z.string().regex(SOURCE_ID_RE, 'Invalid notebook id').optional(),
})

const UpdateNotebookSchema = z
  .object({
    name: z
      .string()
      .trim()
      .min(1, 'A notebook needs a name')
      .max(80, 'Name is too long')
      .optional(),
    defaultModel: ModelChoiceSchema.nullable().optional(),
  })
  .refine((b) => b.name !== undefined || b.defaultModel !== undefined, {
    message: 'Expected a name or a defaultModel',
  })

const UpdateSettingsSchema = z
  .object({
    defaultModel: ModelChoiceSchema.nullable().optional(),
    backgroundModel: ModelChoiceSchema.nullable().optional(),
    showThinking: z.boolean().optional(),
  })
  .refine(
    (v) =>
      v.defaultModel !== undefined ||
      v.backgroundModel !== undefined ||
      v.showThinking !== undefined,
  )

export function notebookRoutes(deps: {
  db: DatabaseSync
  watchers: Map<string, Watcher>
  turns: TurnRegistry
  podcasts?: Pick<PodcastRunner, 'cancelNotebook'>
  uploadsDir?: string
  booksDir?: string
  notebooksDir?: string
  getDetectedProviders: () => Promise<ProviderDto[]>
  podcastCapability: () => Promise<PodcastCapabilityDto>
}): Hono {
  const app = new Hono()

  async function buildSettingsDto(): Promise<SettingsDto> {
    return {
      defaultModel: getGlobalDefault(deps.db),
      resolved: resolveGlobalDefault(deps.db, await deps.getDetectedProviders()),
      backgroundModel: getBackgroundModel(deps.db),
      showThinking: getShowThinking(deps.db),
    }
  }

  app.get('/api/notebooks', (c) => {
    const notebooks = listNotebooks(deps.db).map((n) => buildNotebookDto(deps.db, n))
    notebooks.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    return c.json(notebooks)
  })

  app.post('/api/notebooks', async (c) => {
    let body: unknown
    try {
      body = await c.req.json()
    } catch {
      return c.json({ error: 'Invalid JSON body' }, 400)
    }
    const parsed = CreateNotebookSchema.safeParse(body)
    if (!parsed.success) {
      return c.json({ error: parsed.error.issues[0]?.message ?? 'Invalid request body' }, 400)
    }
    const reqData: CreateNotebookRequest = parsed.data
    try {
      return c.json(buildNotebookDto(deps.db, createNotebook(deps.db, reqData)), 201)
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : String(err) }, 400)
    }
  })

  app.patch('/api/notebooks/:notebookId', async (c) => {
    if (!routeNotebook(deps.db, c)) return unknownNotebook(c)
    let body: unknown
    try {
      body = await c.req.json()
    } catch {
      return c.json({ error: 'Invalid JSON body' }, 400)
    }
    const parsed = UpdateNotebookSchema.safeParse(body)
    if (!parsed.success) {
      return c.json({ error: parsed.error.issues[0]?.message ?? 'Invalid request body' }, 400)
    }
    const reqData: UpdateNotebookRequest = parsed.data
    const id = c.req.param('notebookId')
    if (reqData.defaultModel !== undefined) setNotebookDefault(deps.db, id, reqData.defaultModel)
    const updated =
      reqData.name !== undefined
        ? renameNotebook(deps.db, id, reqData.name)
        : routeNotebook(deps.db, c)
    return updated ? c.json(buildNotebookDto(deps.db, updated)) : unknownNotebook(c)
  })

  app.delete('/api/notebooks/:notebookId', async (c) => {
    const notebook = routeNotebook(deps.db, c)
    if (!notebook) return unknownNotebook(c)
    const sources = listSources(deps.db, notebook.id)
    if (sources.some((s) => s.kind === 'file') && !deps.uploadsDir) {
      return c.json({ error: 'Uploads are not available on this server' }, 503)
    }
    if (sources.some((s) => s.kind === 'book') && !deps.booksDir) {
      return c.json({ error: 'Books are not available on this server' }, 503)
    }
    const threadIds = deps.db
      .prepare('SELECT id FROM threads WHERE notebook_id = ?')
      .all(notebook.id)
      .map((row) => String(row.id))
    await Promise.all([
      ...threadIds.map((id) => deps.turns.stop(id)),
      deps.podcasts?.cancelNotebook(notebook.id),
    ])
    for (const source of sources) {
      const watcher = deps.watchers.get(source.id)
      if (watcher) {
        await watcher.close()
        deps.watchers.delete(source.id)
      }
    }
    try {
      await deleteNotebook(deps.db, notebook.id, {
        uploadsDir: deps.uploadsDir ?? '',
        booksDir: deps.booksDir ?? '',
      })
      if (deps.notebooksDir) await removeNotebookDir(deps.notebooksDir, notebook.id)
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : String(err) }, 500)
    }
    return c.json({ ok: true })
  })

  app.get('/api/notebooks/:notebookId/status', async (c) => {
    const notebook = routeNotebook(deps.db, c)
    if (!notebook) return unknownNotebook(c)
    const sources = listSources(deps.db, notebook.id)
    const sourceDtos = await Promise.all(
      sources.map((s) => buildSourceDto(deps.db, deps.watchers, s)),
    )
    const providers = await deps.getDetectedProviders()
    const podcast = await deps.podcastCapability()
    const status: StatusDto = {
      sources: sourceDtos,
      providers,
      defaultModel: resolveNotebookDefault(deps.db, notebook.id, providers),
      capabilities: { podcast },
    }
    return c.json(status)
  })

  app.get('/api/settings', async (c) => c.json(await buildSettingsDto()))

  app.put('/api/settings', async (c) => {
    const parsed = UpdateSettingsSchema.safeParse(await c.req.json().catch(() => null))
    if (!parsed.success) {
      return c.json(
        {
          error:
            'Expected {"defaultModel"?: {provider, model, effort, fastMode} | null, "backgroundModel"?: {provider, model, effort, fastMode} | null, "showThinking"?: boolean}',
        },
        400,
      )
    }
    const reqData: UpdateSettingsRequest = parsed.data
    if (reqData.defaultModel !== undefined) setGlobalDefault(deps.db, reqData.defaultModel)
    if (reqData.backgroundModel !== undefined) setBackgroundModel(deps.db, reqData.backgroundModel)
    if (reqData.showThinking !== undefined) setShowThinking(deps.db, reqData.showThinking)
    return c.json(await buildSettingsDto())
  })

  app.get('/api/providers', async (c) => {
    const providers = await deps.getDetectedProviders()
    return c.json(providers)
  })

  return app
}
