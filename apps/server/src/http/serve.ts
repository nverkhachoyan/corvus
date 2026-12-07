import { existsSync } from 'node:fs'
import { join } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import { fileURLToPath } from 'node:url'
import { serve } from '@hono/node-server'
import { type Config, loadConfig } from '../config.ts'
import { createIngestRunner, STALE_JOB_MS } from '../ingest/pdf.ts'
import { notebooksDirFor } from '../notebooks/cover.ts'
import { createPodcastRunner } from '../podcasts/runner.ts'
import { createPodcastCapabilityChecker } from '../podcasts/store.ts'
import { defaultMcpLaunch, listProviders } from '../providers.ts'
import { listAllSources, loadSource } from '../registry.ts'
import { booksDirFor, settleIngestJobs } from '../sources/books.ts'
import { uploadsDirFor } from '../sources/uploads.ts'
import type { Watcher } from '../watch/watcher.ts'
import { watchSource } from '../watch/watcher.ts'
import { createApp } from './app.ts'
import { createTurnRegistry } from './turns.ts'

export type ServeOptions = {
  dataDir: string
  host: string
  port: number
  /** Serve the web build; off in dev, where the Vite dev server serves the UI. Default true. */
  web?: boolean
  config?: Pick<Config, 'geminiApiKey' | 'geminiTtsModel' | 'ffmpegBin' | 'ffprobeBin'>
  signal?: AbortSignal
  log: (line: string) => void
}

type FetchHandler = Parameters<typeof serve>[0]['fetch']
type NodeServer = ReturnType<typeof serve>

function isErrnoException(err: unknown): err is NodeJS.ErrnoException {
  return err instanceof Error && 'code' in err
}

/** Starts the HTTP server once it is listening, or fails with a one-line reason. */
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

  // Jobs a restart cut off fail, and stale ones go.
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
  const app = createApp({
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
    notebooksDir,
    webDist,
  })

  // Listen before starting watchers, so a port that can't be bound fails fast with nothing left
  // holding the process open.
  const server = await listen(app.fetch, opts.host, opts.port)
  const address = server.address()
  const port = typeof address === 'object' && address !== null ? address.port : opts.port
  const url = `http://${opts.host}:${port}`
  if (!serveWeb) {
    opts.log(`corvus: API on ${url} (web UI from the Vite dev server)`)
  } else if (!webDist) {
    opts.log(`corvus: ${url} (no web build; run \`pnpm build\`)`)
  } else {
    opts.log(`corvus: ${url}`)
  }

  // Corvus's own copies (uploads, books) change only when Corvus writes them, so they need no
  // watcher.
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

  await new Promise<void>((resolve) => {
    if (opts.signal?.aborted) {
      return resolve()
    }
    opts.signal?.addEventListener('abort', () => resolve(), { once: true })
  })

  await new Promise<void>((resolve) => {
    server.close(() => resolve())
    if ('closeAllConnections' in server && typeof server.closeAllConnections === 'function') {
      server.closeAllConnections()
    }
  })

  // Stop running turns and background jobs so their CLI/ffmpeg processes don't outlive the server.
  await turns.cancelAll()
  await podcastRunner.close()
  const extracting = ingest.running()
  if (extracting) await ingest.cancel(extracting)
  await Promise.all([...watchers.values()].map((w) => w.close()))
}
