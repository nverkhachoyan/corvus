import { existsSync } from 'node:fs'
import type { DatabaseSync } from 'node:sqlite'
import type { ChatProvider } from '@corvus/provider-core/types'
import type { BuildDto } from '@corvus/shared/build'
import type { PodcastCapabilityDto } from '@corvus/shared/podcasts'
import type { ProviderDto } from '@corvus/shared/providers'
import { Hono } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { readServerBuild } from '../build.ts'
import { DEFAULT_GEMINI_TTS_MODEL } from '../config.ts'
import type { IngestRunner } from '../ingest/pdf.ts'
import { getNotebook } from '../notebooks/notebooks.ts'
import { createOverviewService } from '../notebooks/overview.ts'
import type { PodcastRunner } from '../podcasts/runner.ts'
import type { ExtractorCommand } from '../sources/books.ts'
import type { Watcher } from '../watch/watcher.ts'
import { annotationRoutes } from './annotations.ts'
import { artifactRoutes } from './artifacts.ts'
import { bookFixRoutes } from './book-fixes.ts'
import { bookRoutes } from './books.ts'
import { flashcardRoutes } from './flashcards.ts'
import { kitCors, localOnly, loopbackOnly } from './guard.ts'
import { buildNotebookDto, buildSourceDto, resolveLiveVersions } from './helpers.ts'
import { ingestRoutes } from './ingest.ts'
import { notebookHomeRoutes } from './notebook-home.ts'
import { notebookRoutes } from './notebooks.ts'
import { podcastRoutes } from './podcasts.ts'
import { sourceEditRoutes } from './source-edits.ts'
import { sourceRoutes } from './sources.ts'
import { webRoutes } from './static.ts'
import { studyLogRoutes } from './study-log.ts'
import { threadRoutes } from './threads.ts'
import { createTurnRegistry, type TurnRegistry } from './turns.ts'

export type AppDependencies = {
  db: DatabaseSync
  providers: readonly ChatProvider[]
  watchers: Map<string, Watcher>
  startWatcher: (id: string) => Promise<void>
  uploadsDir?: string
  booksDir?: string
  reposDir?: string
  notebooksDir?: string
  webDist?: string
  turns?: TurnRegistry
  /** Started when the server starts, so it describes the code this process loaded. */
  build?: Promise<BuildDto>
  ingest?: { dataDir: string; runner: IngestRunner; extractor?: ExtractorCommand }
  podcast?: {
    runner: PodcastRunner
    capability: () => Promise<PodcastCapabilityDto>
    ttsModel?: string
  }
}

// Default cap for API bodies; PDF and cover uploads enforce their own larger route limits.
export const MAX_REQUEST_BYTES = 4 * 1024 * 1024

export function createApp(deps: AppDependencies): Hono {
  const app = new Hono()
  app.use('*', localOnly())
  app.use('/kit/*', kitCors())
  const requestLimit = bodyLimit({
    maxSize: MAX_REQUEST_BYTES,
    onError: (c) =>
      c.json({ error: `Request body is larger than ${MAX_REQUEST_BYTES / 1024 / 1024} MB` }, 413),
  })
  // PDF and cover uploads have their own, larger limits on their routes.
  const ownLimit = (path: string) =>
    path === '/api/ingest' || /^\/api\/notebooks\/[^/]+\/cover$/.test(path)
  app.use('/api/*', (c, next) =>
    c.req.method === 'POST' && ownLimit(c.req.path) ? next() : requestLimit(c, next),
  )

  let cachedProviders: ProviderDto[] | null = null
  let cacheExpiresAt = 0

  async function getDetectedProviders(): Promise<ProviderDto[]> {
    const now = Date.now()
    if (cachedProviders !== null && now < cacheExpiresAt) {
      return cachedProviders
    }
    const results = await Promise.all(
      deps.providers.map(async (provider) => {
        const detection = await provider.detect()
        const models = await provider.listModels({ probe: detection.available })
        const fastModeReason =
          detection.available && provider.fastModeUnavailable
            ? await provider.fastModeUnavailable()
            : null
        const dto: ProviderDto = {
          id: provider.id,
          label: provider.label,
          available: detection.available,
          detail: detection.detail,
          models: [...models],
        }
        if (provider.complete) dto.images = true
        if (fastModeReason) {
          dto.fastModeUnavailable = fastModeReason
        }
        return dto
      }),
    )
    cachedProviders = results
    cacheExpiresAt = now + 60_000
    return results
  }

  let build = deps.build
  app.get('/api/build', async (c) => {
    build ??= readServerBuild()
    return c.json(await build)
  })

  const turns = deps.turns ?? createTurnRegistry()
  app.get('/api/activity', loopbackOnly(), (c) => {
    const activeTurns = turns.activeCount()
    const podcast = Boolean(deps.podcast?.runner.running())
    const ingest = Boolean(deps.ingest?.runner.running())
    return c.json({
      busy: activeTurns > 0 || podcast || ingest,
      turns: activeTurns,
      podcast,
      ingest,
    })
  })
  const podcastCapability: () => Promise<PodcastCapabilityDto> =
    deps.podcast?.capability ??
    (async () => ({
      available: false,
      reason: 'Podcast generation is not configured on this server',
    }))

  app.route(
    '/',
    notebookRoutes({
      db: deps.db,
      watchers: deps.watchers,
      turns,
      podcasts: deps.podcast?.runner,
      uploadsDir: deps.uploadsDir,
      booksDir: deps.booksDir,
      notebooksDir: deps.notebooksDir,
      getDetectedProviders,
      podcastCapability,
    }),
  )
  app.route(
    '/',
    sourceRoutes({
      db: deps.db,
      watchers: deps.watchers,
      startWatcher: deps.startWatcher,
      uploadsDir: deps.uploadsDir,
      booksDir: deps.booksDir,
      reposDir: deps.reposDir,
      ingestDataDir: deps.ingest?.dataDir,
    }),
  )
  app.route('/', annotationRoutes({ db: deps.db }))
  // Mounted before bookRoutes so GET .../flags precedes GET .../flags/*.
  app.route(
    '/',
    bookFixRoutes({
      db: deps.db,
      booksDir: deps.booksDir,
      providers: deps.providers,
      getDetectedProviders,
    }),
  )
  app.route('/', bookRoutes({ db: deps.db, extractor: deps.ingest?.extractor }))
  app.route(
    '/',
    threadRoutes({
      db: deps.db,
      providers: deps.providers,
      turns,
      getDetectedProviders,
    }),
  )
  app.route('/', artifactRoutes({ db: deps.db }))

  const overview = createOverviewService({
    db: deps.db,
    providers: deps.providers,
    detected: getDetectedProviders,
    log: (line) => console.error(line),
  })
  app.route(
    '/',
    notebookHomeRoutes({
      db: deps.db,
      notebooksDir: deps.notebooksDir,
      overview,
      notebookDto: (id) => {
        const notebook = getNotebook(deps.db, id)
        if (!notebook) throw new Error(`Notebook not found: ${id}`)
        return buildNotebookDto(deps.db, notebook)
      },
    }),
  )
  app.route('/', studyLogRoutes({ db: deps.db }))
  app.route(
    '/',
    sourceEditRoutes({
      db: deps.db,
      buildSourceDto: (record) => buildSourceDto(deps.db, deps.watchers, record),
    }),
  )
  app.route('/', flashcardRoutes({ db: deps.db }))
  app.route(
    '/',
    podcastRoutes({
      db: deps.db,
      notebooksDir: deps.notebooksDir,
      runner: deps.podcast?.runner,
      capability: podcastCapability,
      ttsModel: deps.podcast?.ttsModel ?? DEFAULT_GEMINI_TTS_MODEL,
      resolveLiveVersions: (entries) => resolveLiveVersions(deps.db, entries),
    }),
  )

  if (deps.ingest) {
    app.route(
      '/',
      ingestRoutes({
        db: deps.db,
        dataDir: deps.ingest.dataDir,
        runner: deps.ingest.runner,
        uploadsDir: deps.uploadsDir ?? '',
        booksDir: deps.booksDir ?? '',
        extractor: deps.ingest.extractor,
      }),
    )
  } else {
    app.all('/api/ingest/*', (c) =>
      c.json({ error: 'PDF upload is not set up on this server' }, 503),
    )
  }

  app.all('/api/*', (c) => c.json({ error: 'Not found' }, 404))
  app.all('/api', (c) => c.json({ error: 'Not found' }, 404))

  if (deps.webDist && existsSync(deps.webDist)) {
    app.route('/', webRoutes(deps.webDist))
  }

  app.notFound((c) => c.json({ error: 'Not found' }, 404))

  return app
}
