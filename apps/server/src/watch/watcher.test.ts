import { mkdir, rm, unlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import { tempDir } from '@corvus/testing/server'
import { afterEach, describe, expect, it } from 'vitest'
import { createFolderSource } from '../sources/folder.ts'
import { openMemoryDb } from '../store/db.ts'
import type { WatchEvent, Watcher } from './watcher.ts'
import { watchSource } from './watcher.ts'

const openDbs: DatabaseSync[] = []
const activeWatchers: Watcher[] = []

function makeDb(): DatabaseSync {
  const db = openMemoryDb()
  openDbs.push(db)
  return db
}

function registerSourceRow(db: DatabaseSync, id: string, rootPath: string): void {
  db.prepare('INSERT INTO sources (id, kind, root_path) VALUES (?, ?, ?)').run(
    id,
    'folder',
    rootPath,
  )
}

async function waitFor(predicate: () => boolean, timeoutMs = 4000): Promise<void> {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (predicate()) {
      return
    }
    await new Promise((resolve) => setTimeout(resolve, 50))
  }
  if (!predicate()) {
    throw new Error(`waitFor timed out after ${timeoutMs}ms`)
  }
}

function getChunkTexts(db: DatabaseSync, sourceId: string, path: string): string[] {
  const rows = db
    .prepare('SELECT text FROM chunks WHERE source_id = ? AND path = ? ORDER BY start_line')
    .all(sourceId, path)
  return rows.map((row) => {
    if (typeof row.text !== 'string') {
      throw new Error('Expected string text column')
    }
    return row.text
  })
}

function getIndexedPaths(db: DatabaseSync, sourceId: string): string[] {
  const rows = db
    .prepare('SELECT DISTINCT path FROM chunks WHERE source_id = ? ORDER BY path')
    .all(sourceId)
  return rows.map((row) => {
    if (typeof row.path !== 'string') {
      throw new Error('Expected string path column')
    }
    return row.path
  })
}

afterEach(async () => {
  while (activeWatchers.length > 0) {
    await activeWatchers.pop()?.close()
  }
  while (openDbs.length > 0) {
    openDbs.pop()?.close()
  }
})

describe('watchSource', () => {
  it('emits ready with stats for pre-existing files', async () => {
    const dir = await tempDir('corvus-watch-ready-')
    await writeFile(join(dir, 'one.md'), '# One\nInitial content.\n')
    await writeFile(join(dir, 'two.md'), '# Two\nMore content.\n')

    const db = makeDb()
    registerSourceRow(db, 'notes', dir)
    const source = createFolderSource('notes', dir)
    const events: WatchEvent[] = []

    const watcher = await watchSource(db, source, {
      debounceMs: 50,
      onEvent: (e) => events.push(e),
    })
    activeWatchers.push(watcher)

    const ready = events.find((e) => e.type === 'ready')
    expect(ready).toBeDefined()
    if (ready?.type === 'ready') {
      expect(ready.stats.added).toBe(2)
      expect(ready.stats.chunks).toBeGreaterThanOrEqual(2)
    }
    expect(getIndexedPaths(db, 'notes')).toEqual(['one.md', 'two.md'])
  })

  it('indexes newly created files, updates on edit, and removes on delete', async () => {
    const dir = await tempDir('corvus-watch-crud-')
    const db = makeDb()
    registerSourceRow(db, 'notes', dir)
    const source = createFolderSource('notes', dir)
    const events: WatchEvent[] = []

    const watcher = await watchSource(db, source, {
      debounceMs: 50,
      onEvent: (e) => events.push(e),
    })
    activeWatchers.push(watcher)

    const filePath = join(dir, 'live.md')
    await writeFile(filePath, '# Live\nalpha_token_123\n')
    await waitFor(() =>
      getChunkTexts(db, 'notes', 'live.md').join('\n').includes('alpha_token_123'),
    )
    await watcher.idle()

    expect(
      events.some((e) => e.type === 'indexed' && e.path === 'live.md' && e.result === 'added'),
    ).toBe(true)

    await writeFile(filePath, '# Live\nbeta_token_456\n')
    await waitFor(() => getChunkTexts(db, 'notes', 'live.md').join('\n').includes('beta_token_456'))
    await watcher.idle()

    expect(getChunkTexts(db, 'notes', 'live.md').join('\n')).not.toContain('alpha_token_123')
    expect(
      events.some((e) => e.type === 'indexed' && e.path === 'live.md' && e.result === 'updated'),
    ).toBe(true)

    await unlink(filePath)
    await waitFor(() => getChunkTexts(db, 'notes', 'live.md').length === 0)
    await watcher.idle()

    expect(
      events.some((e) => e.type === 'indexed' && e.path === 'live.md' && e.result === 'removed'),
    ).toBe(true)
  })

  it('never indexes files inside ignored dirs or node_modules', async () => {
    const dir = await tempDir('corvus-watch-ignore-')
    await mkdir(join(dir, 'drafts'), { recursive: true })
    await mkdir(join(dir, 'node_modules', 'pkg'), { recursive: true })
    await writeFile(join(dir, 'drafts', 'pre.md'), '# Draft\nShould be ignored.\n')
    await writeFile(join(dir, 'node_modules', 'pkg', 'index.js'), 'export const x = 1\n')

    const db = makeDb()
    registerSourceRow(db, 'notes', dir)
    const source = createFolderSource('notes', dir, { ignore: ['drafts/**'] })
    const events: WatchEvent[] = []

    const watcher = await watchSource(db, source, {
      debounceMs: 50,
      onEvent: (e) => events.push(e),
    })
    activeWatchers.push(watcher)

    expect(getIndexedPaths(db, 'notes')).toEqual([])

    await writeFile(join(dir, 'drafts', 'new.md'), '# New Draft\nIgnored too.\n')
    await writeFile(join(dir, 'node_modules', 'pkg', 'added.js'), 'export const y = 2\n')
    await writeFile(join(dir, 'sentinel.md'), '# Sentinel\nVisible file.\n')

    await waitFor(() => getIndexedPaths(db, 'notes').includes('sentinel.md'))
    await watcher.idle()

    expect(getIndexedPaths(db, 'notes')).toEqual(['sentinel.md'])
    expect(
      events.some(
        (e) =>
          e.type === 'indexed' &&
          (e.path.startsWith('drafts/') || e.path.startsWith('node_modules/')),
      ),
    ).toBe(false)
  })

  it('removes chunks for all files inside a deleted directory', async () => {
    const dir = await tempDir('corvus-watch-unlinkdir-')
    await mkdir(join(dir, 'chapter1', 'nested'), { recursive: true })
    await writeFile(join(dir, 'chapter1', 'a.md'), '# A\nFirst file.\n')
    await writeFile(join(dir, 'chapter1', 'nested', 'b.md'), '# B\nSecond file.\n')
    await writeFile(join(dir, 'keep.md'), '# Keep\nStays indexed.\n')

    const db = makeDb()
    registerSourceRow(db, 'notes', dir)
    const source = createFolderSource('notes', dir)

    const watcher = await watchSource(db, source, { debounceMs: 50 })
    activeWatchers.push(watcher)

    expect(getIndexedPaths(db, 'notes')).toEqual([
      'chapter1/a.md',
      'chapter1/nested/b.md',
      'keep.md',
    ])

    await rm(join(dir, 'chapter1'), { recursive: true, force: true })
    await waitFor(() => {
      const paths = getIndexedPaths(db, 'notes')
      return !paths.includes('chapter1/a.md') && !paths.includes('chapter1/nested/b.md')
    })
    await watcher.idle()

    expect(getIndexedPaths(db, 'notes')).toEqual(['keep.md'])
  })

  it('reports a deleted directory it cannot clear as an error event', async () => {
    const dir = await tempDir('corvus-watch-unlinkdir-fail-')
    await mkdir(join(dir, 'chapter1'), { recursive: true })
    await writeFile(join(dir, 'chapter1', 'a.md'), '# A\nFirst file.\n')

    const db = makeDb()
    registerSourceRow(db, 'notes', dir)
    const events: WatchEvent[] = []
    const watcher = await watchSource(db, createFolderSource('notes', dir), {
      debounceMs: 50,
      onEvent: (e) => events.push(e),
    })
    activeWatchers.push(watcher)

    openDbs.splice(openDbs.indexOf(db), 1)
    db.close()
    await rm(join(dir, 'chapter1'), { recursive: true, force: true })
    await waitFor(() => events.some((e) => e.type === 'error' && e.path === 'chapter1'))
    await watcher.idle()
  })

  it('stops further indexing after close()', async () => {
    const dir = await tempDir('corvus-watch-close-')
    await writeFile(join(dir, 'initial.md'), '# Initial\nHello.\n')

    const db = makeDb()
    registerSourceRow(db, 'notes', dir)
    const source = createFolderSource('notes', dir)
    const events: WatchEvent[] = []

    const watcher = await watchSource(db, source, {
      debounceMs: 50,
      onEvent: (e) => events.push(e),
    })

    await watcher.close()

    await writeFile(join(dir, 'after-close.md'), '# After\nShould not be indexed.\n')
    await watcher.idle()

    // Also verify no delayed debounce fires after close
    await new Promise((resolve) => setTimeout(resolve, 150))
    expect(getIndexedPaths(db, 'notes')).toEqual(['initial.md'])
    expect(events.some((e) => e.type === 'indexed' && e.path === 'after-close.md')).toBe(false)
  })
})
