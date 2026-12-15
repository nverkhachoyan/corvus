import type { Stats } from 'node:fs'
import { realpath } from 'node:fs/promises'
import { dirname, isAbsolute, matchesGlob, relative, sep } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import { watch } from 'chokidar'
import type { IndexStats } from '../index/indexer.ts'
import { indexPath, indexSource } from '../index/indexer.ts'
import {
  hasSkippedSegment,
  isDatabaseFileName,
  isDataDirSync,
  isIncluded,
} from '../sources/paths.ts'
import type { Source, SourceConfig } from '../sources/types.ts'

export type WatchEvent =
  | { type: 'ready'; stats: IndexStats }
  | { type: 'indexed'; path: string; result: 'added' | 'updated' | 'removed' | 'unchanged' }
  | { type: 'error'; path: string | null; error: Error }

export type Watcher = {
  close(): Promise<void>
  idle(): Promise<void>
}

export type WatchOptions = {
  debounceMs?: number
  onEvent?: (e: WatchEvent) => void
}

const DEFAULT_DEBOUNCE_MS = 250

function toError(err: unknown): Error {
  return err instanceof Error ? err : new Error(String(err))
}

function toRelPath(realRoot: string, absPath: string): string | null {
  const rel = relative(realRoot, absPath)
  if (rel === '') {
    return ''
  }
  if (rel.startsWith('..') || isAbsolute(rel)) {
    return null
  }
  return sep === '/' ? rel : rel.split(sep).join('/')
}

function escapeLike(value: string): string {
  return value.replaceAll('\\', '\\\\').replaceAll('%', '\\%').replaceAll('_', '\\_')
}

function isIgnoredDir(config: SourceConfig, relDir: string): boolean {
  if (!config.ignore || config.ignore.length === 0) {
    return false
  }
  const probe = `${relDir}/x`
  return config.ignore.some((glob) => matchesGlob(probe, glob) || matchesGlob(relDir, glob))
}

function createIgnoredMatcher(
  realRoot: string,
  config: SourceConfig,
): (absPath: string, stats?: Stats) => boolean {
  return (absPath: string, stats?: Stats): boolean => {
    const relPath = toRelPath(realRoot, absPath)
    if (relPath === '') {
      return false
    }
    if (relPath === null) {
      return true
    }
    if (hasSkippedSegment(relPath)) {
      return true
    }
    if (stats === undefined || stats.isDirectory()) {
      return isDataDirSync(absPath) || isIgnoredDir(config, relPath)
    }
    if (isDatabaseFileName(relPath.split('/').at(-1) ?? '') || isDataDirSync(dirname(absPath))) {
      return true
    }
    return !isIncluded(config, relPath)
  }
}

export async function watchSource(
  db: DatabaseSync,
  source: Source,
  opts?: WatchOptions,
): Promise<Watcher> {
  const debounceMs = opts?.debounceMs ?? DEFAULT_DEBOUNCE_MS
  const emit = (event: WatchEvent): void => {
    opts?.onEvent?.(event)
  }

  const realRoot = await realpath(source.root)
  const timers = new Map<string, ReturnType<typeof setTimeout>>()
  const idleWaiters: Array<() => void> = []
  let queue: Promise<void> = Promise.resolve()
  let pendingTasks = 0
  let closed = false
  let closePromise: Promise<void> | null = null

  function notifyIdleIfReady(): void {
    if (timers.size === 0 && pendingTasks === 0 && idleWaiters.length > 0) {
      const waiters = idleWaiters.splice(0)
      for (const resolve of waiters) {
        resolve()
      }
    }
  }

  function enqueue(fn: () => Promise<void>): Promise<void> {
    pendingTasks += 1
    const run = queue.then(async () => {
      try {
        await fn()
      } finally {
        pendingTasks -= 1
        notifyIdleIfReady()
      }
    })
    queue = run.catch(() => {})
    return run
  }

  async function runIndexPath(relPath: string): Promise<void> {
    if (closed) {
      return
    }
    try {
      const result = await indexPath(db, source, relPath)
      emit({ type: 'indexed', path: relPath, result })
    } catch (err) {
      emit({ type: 'error', path: relPath, error: toError(err) })
    }
  }

  function schedulePath(relPath: string): void {
    if (closed) {
      return
    }
    const existing = timers.get(relPath)
    if (existing !== undefined) {
      clearTimeout(existing)
    }
    const timer = setTimeout(() => {
      timers.delete(relPath)
      if (closed) {
        notifyIdleIfReady()
        return
      }
      void enqueue(() => runIndexPath(relPath))
    }, debounceMs)
    timers.set(relPath, timer)
  }

  function handleFileEvent(absPath: string): void {
    const relPath = toRelPath(realRoot, absPath)
    if (!relPath) {
      return
    }
    schedulePath(relPath)
  }

  function handleUnlinkDir(absPath: string): void {
    if (closed) {
      return
    }
    const relDir = toRelPath(realRoot, absPath)
    if (!relDir) {
      return
    }
    const prefix = `${relDir}/`
    for (const [pendingPath, timer] of timers) {
      if (pendingPath.startsWith(prefix)) {
        clearTimeout(timer)
        timers.delete(pendingPath)
      }
    }
    void enqueue(async () => {
      if (closed) {
        return
      }
      try {
        const rows = db
          .prepare(
            "SELECT DISTINCT path FROM chunks WHERE source_id = ? AND path LIKE ? ESCAPE '\\'",
          )
          .all(source.id, `${escapeLike(relDir)}/%`)
        for (const row of rows) {
          if (closed) {
            return
          }
          const indexedPath = row.path
          if (typeof indexedPath === 'string') {
            await runIndexPath(indexedPath)
          }
        }
      } catch (err) {
        emit({ type: 'error', path: relDir, error: toError(err) })
      }
    })
  }

  const fsWatcher = watch(realRoot, {
    ignoreInitial: true,
    awaitWriteFinish: false,
    backend: 'native',
    followSymlinks: false,
    ignored: createIgnoredMatcher(realRoot, source.config),
  })

  fsWatcher.on('add', handleFileEvent)
  fsWatcher.on('change', handleFileEvent)
  fsWatcher.on('unlink', handleFileEvent)
  fsWatcher.on('unlinkDir', handleUnlinkDir)
  fsWatcher.on('error', (err: unknown) => {
    emit({ type: 'error', path: null, error: toError(err) })
  })

  function close(): Promise<void> {
    if (closePromise !== null) {
      return closePromise
    }
    closed = true
    for (const timer of timers.values()) {
      clearTimeout(timer)
    }
    timers.clear()
    notifyIdleIfReady()
    closePromise = (async () => {
      await fsWatcher.close()
      await queue
      notifyIdleIfReady()
    })()
    return closePromise
  }

  function idle(): Promise<void> {
    if (timers.size === 0 && pendingTasks === 0) {
      return Promise.resolve()
    }
    return new Promise<void>((resolve) => {
      idleWaiters.push(resolve)
    })
  }

  await new Promise<void>((resolve) => {
    fsWatcher.once('ready', () => {
      resolve()
    })
  })

  try {
    await enqueue(async () => {
      const stats = await indexSource(db, source)
      emit({ type: 'ready', stats })
    })
  } catch (err) {
    await close()
    throw err
  }

  return { close, idle }
}
