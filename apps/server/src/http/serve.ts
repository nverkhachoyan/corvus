import { existsSync } from 'node:fs'
import { join } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import { fileURLToPath } from 'node:url'
import { serve } from '@hono/node-server'
import { defaultMcpLaunch, listProviders } from '../providers/index.ts'
import { listSources, loadSource } from '../registry.ts'
import type { Watcher } from '../watch/index.ts'
import { watchSource } from '../watch/index.ts'
import { createApp } from './app.ts'
import { createTurnRegistry } from './turns.ts'

export type ServeOptions = {
  dataDir: string
  host: string
  port: number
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

  const sources = listSources(db)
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

  const webDistPath = fileURLToPath(new URL('../../../web/dist', import.meta.url))
  const webDist = existsSync(webDistPath) ? webDistPath : undefined

  const turns = createTurnRegistry()
  const app = createApp({
    turns,
    db,
    providers,
    watchers,
    startWatcher,
    webDist,
  })

  const server = serve(
    {
      fetch: app.fetch,
      hostname: opts.host,
      port: opts.port,
    },
    (info) => {
      opts.log(`corvus: http://${opts.host}:${info.port}`)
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
  await Promise.all([...watchers.values()].map((w) => w.close()))
}
