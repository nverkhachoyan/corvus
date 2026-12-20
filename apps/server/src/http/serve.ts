import { existsSync } from 'node:fs'
import { join } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import { fileURLToPath } from 'node:url'
import { describeBuild } from '@corvus/shared/build'
import { serve } from '@hono/node-server'
import { readServerBuild } from '../build.ts'
import { startDraftRecovery } from '../chat/drafts.ts'
import { type Config, loadConfig } from '../config.ts'
import { createIngestRunner, STALE_JOB_MS } from '../ingest/pdf.ts'
import { startLeftoverTidy } from '../leftovers.ts'
import { notebooksDirFor } from '../notebooks/cover.ts'
import { createPodcastRunner } from '../podcasts/runner.ts'
import { createPodcastCapabilityChecker } from '../podcasts/store.ts'
import { defaultMcpLaunch, listProviders } from '../providers.ts'
import { listAllSources, loadSource } from '../registry.ts'
import { startRemotePulls } from '../remotes.ts'
import { booksDirFor, settleIngestJobs } from '../sources/books.ts'
import { reposDirFor } from '../sources/remote.ts'
import { uploadsDirFor } from '../sources/uploads.ts'
import type { Watcher } from '../watch/watcher.ts'
import { watchSource } from '../watch/watcher.ts'
import { createApp } from './app.ts'
import { createTurnRegistry } from './turns.ts'

const DEFAULT_DRAIN_TIMEOUT_MS = 5_000

export type ServeOptions = {
  dataDir: string
  host: string
  port: number
  // Default true; off in dev when Vite serves the UI.
  web?: boolean
  config?: Pick<Config, 'geminiApiKey' | 'geminiTtsModel' | 'ffmpegBin' | 'ffprobeBin'>
  signal?: AbortSignal
  drainTimeoutMs?: number
  log: (line: string) => void
}

type FetchHandler = Parameters<typeof serve>[0]['fetch']
type FetchEnv = Parameters<FetchHandler>[1]
type NodeServer = ReturnType<typeof serve>

export type RequestDrainer = {
  fetch: FetchHandler
  close(
    server: NodeServer,
    opts?: { timeoutMs?: number; log?: (line: string) => void },
  ): Promise<void>
}

function isEventStream(response: unknown): boolean {
  return (
    response instanceof Response &&
    (response.headers.get('content-type')?.toLowerCase().startsWith('text/event-stream') ?? false)
  )
}

function waitForOutgoing(outgoing: FetchEnv['outgoing']): Promise<void> {
  if (outgoing.writableEnded || outgoing.destroyed) return Promise.resolve()
  return new Promise((resolve) => {
    const done = () => {
      outgoing.off('finish', done)
      outgoing.off('close', done)
      resolve()
    }
    outgoing.once('finish', done)
    outgoing.once('close', done)
  })
}

export function createRequestDrainer(inner: FetchHandler): RequestDrainer {
  let shuttingDown = false
  const inFlight = new Set<Promise<void>>()

  const fetch: FetchHandler = async (request, env) => {
    if (shuttingDown) {
      return new Response(JSON.stringify({ error: 'Server is shutting down' }), {
        status: 503,
        headers: { 'Content-Type': 'application/json', Connection: 'close' },
      })
    }
    let markDone!: () => void
    const done = new Promise<void>((resolve) => {
      markDone = resolve
    })
    inFlight.add(done)
    const finish = () => {
      inFlight.delete(done)
      markDone()
    }
    try {
      const response = await inner(request, env)
      // SSE streams stay open until turns end or sockets close and don't touch the database.
      if (isEventStream(response)) {
        finish()
      } else {
        void waitForOutgoing(env.outgoing).then(finish)
      }
      return response
    } catch (err) {
      finish()
      throw err
    }
  }

  async function close(
    server: NodeServer,
    opts?: { timeoutMs?: number; log?: (line: string) => void },
  ): Promise<void> {
    shuttingDown = true
    const serverClosed = new Promise<void>((resolve) => {
      server.close(() => resolve())
    })
    if ('closeIdleConnections' in server && typeof server.closeIdleConnections === 'function') {
      server.closeIdleConnections()
    }
    const timeoutMs = opts?.timeoutMs ?? DEFAULT_DRAIN_TIMEOUT_MS
    let timedOut = false
    if (inFlight.size > 0) {
      let timer: ReturnType<typeof setTimeout> | undefined
      const timeout = new Promise<void>((resolve) => {
        timer = setTimeout(() => {
          timedOut = true
          resolve()
        }, timeoutMs)
        timer.unref()
      })
      try {
        await Promise.race([Promise.all([...inFlight]).then(() => undefined), timeout])
      } finally {
        clearTimeout(timer)
      }
    }
    if (timedOut && inFlight.size > 0) {
      opts?.log?.(`corvus: shutdown timed out with ${inFlight.size} request(s) still in flight`)
    }
    if ('closeAllConnections' in server && typeof server.closeAllConnections === 'function') {
      server.closeAllConnections()
    }
    await serverClosed
  }

  return { fetch, close }
}

function isErrnoException(err: unknown): err is NodeJS.ErrnoException {
  return err instanceof Error && 'code' in err
}

export function listen(fetch: FetchHandler, host: string, port: number): Promise<NodeServer> {
  return new Promise((resolve, reject) => {
    let server: NodeServer
    const fail = (err: unknown): void => {
      if (isErrnoException(err) && err.code === 'EADDRINUSE') {
        reject(new Error(`Port ${port} is already in use`))
      } else if (isErrnoException(err) && err.code === 'EADDRNOTAVAIL') {
        reject(new Error(`Can't listen on ${host}: address not available`))
      } else {
        reject(err instanceof Error ? err : new Error(String(err)))
      }
    }
    try {
      server = serve({ fetch, hostname: host, port }, () => {
        server.off('error', fail)
        resolve(server)
      })
    } catch (err) {
      fail(err)
      return
    }
    server.once('error', fail)
  })
}

export async function runServe(db: DatabaseSync, opts: ServeOptions): Promise<void> {
  const watchers = new Map<string, Watcher>()

  async function startWatcher(id: string): Promise<void> {
    const existing = watchers.get(id)
    if (existing) {
      await existing.close()
      watchers.delete(id)
    }
    const source = await loadSource(db, id)
    const watcher = await watchSource(db, source, {
      onEvent: (e) => {
        if (e.type === 'error') {
          opts.log(`${id}: error${e.path ? ` in ${e.path}` : ''}: ${e.error.message}`)
        }
      },
    })
    watchers.set(id, watcher)
  }

  const providers = listProviders({
    mcp: defaultMcpLaunch(opts.dataDir),
    workDir: join(opts.dataDir, 'harness'),
  })

  const serveWeb = opts.web ?? true
  const webDistPath = fileURLToPath(new URL('../../../web/dist', import.meta.url))
  const webDist = serveWeb && existsSync(webDistPath) ? webDistPath : undefined

  const settled = await settleIngestJobs(opts.dataDir, { maxAgeMs: STALE_JOB_MS }).catch(
    (err: unknown) => {
      opts.log(`ingest: ${err instanceof Error ? err.message : String(err)}`)
      return { interrupted: [], removed: [] }
    },
  )
  for (const id of settled.interrupted) opts.log(`ingest: ${id} was cut off by a restart`)
  if (settled.removed.length > 0) {
    opts.log(`ingest: removed ${settled.removed.length} stale job(s)`)
  }
  const drafts = startDraftRecovery(db, { log: opts.log })
  const ingest = createIngestRunner({ db, dataDir: opts.dataDir, providers })
  const cfg = opts.config ?? loadConfig()
  const notebooksDir = notebooksDirFor(opts.dataDir)
  const podcastCapability = createPodcastCapabilityChecker({
    geminiApiKey: cfg.geminiApiKey,
    ffmpegBin: cfg.ffmpegBin,
  })
  const podcastRunner = createPodcastRunner({
    db,
    notebooksDir,
    providers,
    geminiApiKey: cfg.geminiApiKey,
    ttsModel: cfg.geminiTtsModel,
    ffmpegBin: cfg.ffmpegBin,
    ffprobeBin: cfg.ffprobeBin,
    log: opts.log,
  })

  const turns = createTurnRegistry()
  const build = readServerBuild()
  const app = createApp({
    build,
    ingest: { dataDir: opts.dataDir, runner: ingest },
    podcast: {
      runner: podcastRunner,
      capability: podcastCapability,
      ttsModel: cfg.geminiTtsModel,
    },
    turns,
    db,
    providers,
    watchers,
    startWatcher,
    uploadsDir: uploadsDirFor(opts.dataDir),
    booksDir: booksDirFor(opts.dataDir),
    reposDir: reposDirFor(opts.dataDir),
    notebooksDir,
    webDist,
  })

  const drainer = createRequestDrainer(app.fetch)
  // Listen before starting watchers so bind failure exits without dangling watchers.
  const server = await listen(drainer.fetch, opts.host, opts.port)
  const address = server.address()
  const port = typeof address === 'object' && address !== null ? address.port : opts.port
  const url = `http://${opts.host}:${port}`
  const { version, commit } = await build
  opts.log(`corvus ${describeBuild(version, commit)}`)
  if (!serveWeb) {
    opts.log(`corvus: API on ${url} (web UI from the Vite dev server)`)
  } else if (!webDist) {
    opts.log(`corvus: ${url} (no web build; run \`pnpm build\`)`)
  } else {
    opts.log(`corvus: ${url}`)
  }

  // Uploads and books change only when Corvus writes them, so they need no watcher.
  const sources = listAllSources(db).filter((s) => s.kind !== 'file' && s.kind !== 'book')
  for (const s of sources) {
    if (opts.signal?.aborted) break
    try {
      await startWatcher(s.id)
    } catch (err) {
      opts.log(
        `${s.id}: error starting watcher: ${err instanceof Error ? err.message : String(err)}`,
      )
    }
  }

  const pulls = startRemotePulls(db, { log: opts.log })
  const tidy = startLeftoverTidy(
    db,
    {
      booksDir: booksDirFor(opts.dataDir),
      uploadsDir: uploadsDirFor(opts.dataDir),
      reposDir: reposDirFor(opts.dataDir),
    },
    { log: opts.log },
  )

  await new Promise<void>((resolve) => {
    if (opts.signal?.aborted) {
      return resolve()
    }
    opts.signal?.addEventListener('abort', () => resolve(), { once: true })
  })

  await drainer.close(server, {
    timeoutMs: opts.drainTimeoutMs,
    log: opts.log,
  })

  // Stop running turns and background jobs so their CLI/ffmpeg processes don't outlive the server.
  await turns.cancelAll()
  drafts.close()
  await podcastRunner.close()
  await pulls.close()
  await tidy.close()
  const extracting = ingest.running()
  if (extracting) await ingest.cancel(extracting)
  await Promise.all([...watchers.values()].map((w) => w.close()))
}
