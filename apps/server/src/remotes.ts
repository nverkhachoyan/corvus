import type { DatabaseSync } from 'node:sqlite'
import { type IndexStats, indexSource } from './index/indexer.ts'
import {
  addSource,
  assertNewSourceId,
  getSource,
  listAllSources,
  loadSource,
  setSourceRemote,
} from './registry.ts'
import { withSourceLock } from './source-lock.ts'
import { checkRepoUrl, cloneRepo, pullRepo, removeClone } from './sources/remote.ts'
import type { Source, SourceConfig } from './sources/types.ts'

const PULL_INTERVAL_MS = 60 * 60_000

export type PullResult = {
  changed: boolean
  head: string | null
  pulledAt: string
  index: IndexStats | null
}

/** Clones a public https repository into Corvus's data dir and registers it as a read-only git source. */
export async function addRemoteSource(
  db: DatabaseSync,
  input: {
    id: string
    notebookId: string
    url: string
    reposDir: string
    config?: SourceConfig
    now?: () => Date
  },
): Promise<Source> {
  const checked = checkRepoUrl(input.url)
  if (!checked.ok) throw new Error(checked.error)
  assertNewSourceId(db, input.id, input.notebookId)
  const now = input.now ?? (() => new Date())
  return withSourceLock(db, input.id, async () => {
    const root = await cloneRepo(input.reposDir, input.id, checked.url)
    try {
      return await addSource(db, {
        id: input.id,
        notebookId: input.notebookId,
        kind: 'git',
        rootPath: root,
        config: {
          ...input.config,
          readOnly: true,
          remote: { url: checked.url, pulledAt: now().toISOString() },
        },
      })
    } catch (err) {
      await removeClone(root)
      throw err
    }
  })
}

/** Pulls a cloned source and re-indexes it when the pull brought new commits. */
export async function pullRemoteSource(
  db: DatabaseSync,
  id: string,
  opts: { now?: () => Date; signal?: AbortSignal } = {},
): Promise<PullResult> {
  const now = opts.now ?? (() => new Date())
  const record = getSource(db, id)
  if (!record) throw new Error(`Unknown source: ${id}`)
  const remote = record.config.remote
  if (record.kind !== 'git' || !remote) {
    throw new Error(`${id} is not a repository Corvus cloned, so there is nothing to pull`)
  }
  const pulled = await withSourceLock(db, id, async () => {
    try {
      const result = await pullRepo(record.rootPath, remote.url, opts.signal)
      const pulledAt = now().toISOString()
      setSourceRemote(db, id, { url: remote.url, pulledAt })
      return { ...result, pulledAt }
    } catch (err) {
      if (opts.signal?.aborted) throw err
      const message = err instanceof Error ? err.message : String(err)
      setSourceRemote(db, id, { ...remote, error: message })
      throw new Error(`Could not pull ${id}: ${message}`, { cause: err })
    }
  })
  const index = pulled.changed ? await indexSource(db, await loadSource(db, id)) : null
  return { ...pulled, index }
}

/** Pulls every cloned source once an interval, one at a time. */
export function startRemotePulls(
  db: DatabaseSync,
  opts: { intervalMs?: number; log: (line: string) => void },
): { close(): Promise<void> } {
  let running: Promise<void> = Promise.resolve()
  const stop = new AbortController()
  async function pullAll(): Promise<void> {
    const clones = listAllSources(db).filter((s) => s.kind === 'git' && s.config.remote)
    for (const source of clones) {
      if (stop.signal.aborted) return
      try {
        const result = await pullRemoteSource(db, source.id, { signal: stop.signal })
        if (result.changed) opts.log(`${source.id}: pulled ${result.head?.slice(0, 7) ?? ''}`)
      } catch (err) {
        if (stop.signal.aborted) return
        opts.log(err instanceof Error ? err.message : String(err))
      }
    }
  }
  const timer = setInterval(() => {
    running = running
      .then(pullAll)
      .catch((err: unknown) => opts.log(err instanceof Error ? err.message : String(err)))
  }, opts.intervalMs ?? PULL_INTERVAL_MS)
  timer.unref()
  return {
    async close() {
      stop.abort()
      clearInterval(timer)
      await running
    },
  }
}
