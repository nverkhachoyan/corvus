import { existsSync } from 'node:fs'
import { join } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import { fileURLToPath } from 'node:url'
import { serve } from '@hono/node-server'
import { createIngestRunner, STALE_JOB_MS } from '../ingest.ts'
import { notebooksDirFor } from '../notebook-cover.ts'
import { defaultMcpLaunch, listProviders } from '../providers/index.ts'
import { listAllSources, loadSource } from '../registry.ts'
import { booksDirFor, settleIngestJobs } from '../sources/books.ts'
import { uploadsDirFor } from '../sources/uploads.ts'
import type { Watcher } from '../watch/index.ts'
import { watchSource } from '../watch/index.ts'
import { createApp } from './app.ts'
import { createTurnRegistry } from './turns.ts'

export type ServeOptions = {
  dataDir: string
  host: string
  port: number
  /** Serve the web build; off in dev, where the Vite dev server serves the UI. Default true. */
  web?: boolean
  signal?: AbortSignal
  log: (line: string) => void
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

  // Corvus's own copies (uploads, books) change only when Corvus writes them, so they need no
  // watcher.
  const sources = listAllSources(db).filter((s) => s.kind !== 'file' && s.kind !== 'book')
  for (const s of sources) {
    try {
      await startWatcher(s.id)
    } catch (err) {
      opts.log(
        `${s.id}: error starting watcher: ${err instanceof Error ? err.message : String(err)}`,
      )
    }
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

  const turns = createTurnRegistry()
  const app = createApp({
    ingest: { dataDir: opts.dataDir, runner: ingest },
    turns,
    db,
    providers,
    watchers,
    startWatcher,
    uploadsDir: uploadsDirFor(opts.dataDir),
    booksDir: booksDirFor(opts.dataDir),
    notebooksDir: notebooksDirFor(opts.dataDir),
    webDist,
  })

  const server = serve(
    {
      fetch: app.fetch,
      hostname: opts.host,
      port: opts.port,
    },
    (info) => {
      if (!serveWeb) {
        opts.log(
          `corvus: API on http://${opts.host}:${info.port} (web UI from the Vite dev server)`,
        )
      } else if (!webDist) {
        opts.log(`corvus: http://${opts.host}:${info.port} (no web build; run \`pnpm build\`)`)
      } else {
        opts.log(`corvus: http://${opts.host}:${info.port}`)
      }
    },
  )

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

  // Stop running turns so their CLI processes don't outlive the server.
  await turns.cancelAll()
  const extracting = ingest.running()
  if (extracting) await ingest.cancel(extracting)
  await Promise.all([...watchers.values()].map((w) => w.close()))
}
