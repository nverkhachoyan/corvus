import type { DatabaseSync, StatementSync } from 'node:sqlite'
import type { Source } from '../sources/index.ts'
import { isRefablePath, roleFor } from '../sources/index.ts'
import { isIncluded } from '../sources/paths.ts'
import { CHUNKER_VERSION, chunkFile } from './chunk.ts'

export type IndexStats = {
  added: number
  updated: number
  removed: number
  unchanged: number
  chunks: number
}

const FOLDER_SKIPPED_DIRS = new Set(['.git', 'node_modules'])

/** Stored version = chunker version + file version, so chunker changes force a re-chunk. */
function indexVersion(fileVersion: string): string {
  return `c${CHUNKER_VERSION}/${fileVersion}`
}

function assertSourceExists(db: DatabaseSync, sourceId: string): void {
  const row = db.prepare('SELECT id FROM sources WHERE id = ?').get(sourceId)
  if (!row) {
    throw new Error(`Source "${sourceId}" does not exist in sources table`)
  }
}

/** Thrown when a source is removed while it is being indexed. */
export class SourceRemovedError extends Error {
  readonly sourceId: string
  constructor(sourceId: string) {
    super(`Source ${sourceId} was removed`)
    this.name = 'SourceRemovedError'
    this.sourceId = sourceId
  }
}

function sourceExists(db: DatabaseSync, sourceId: string): boolean {
  return db.prepare('SELECT 1 FROM sources WHERE id = ?').get(sourceId) !== undefined
}

/**
 * Runs an index pass, reporting a source removed partway through (whose chunk writes then fail
 * on the foreign key, or whose files vanish) as a SourceRemovedError rather than a raw error.
 */
async function whileSourceExists<T>(
  db: DatabaseSync,
  sourceId: string,
  run: () => Promise<T>,
): Promise<T> {
  let result: T
  try {
    result = await run()
  } catch (err) {
    if (!sourceExists(db, sourceId)) throw new SourceRemovedError(sourceId)
    throw err
  }
  if (!sourceExists(db, sourceId)) throw new SourceRemovedError(sourceId)
  return result
}

function isEnoent(err: unknown): boolean {
  return typeof err === 'object' && err !== null && 'code' in err && err.code === 'ENOENT'
}

function inTransaction<T>(db: DatabaseSync, fn: () => T): T {
  db.exec('BEGIN')
  try {
    const result = fn()
    db.exec('COMMIT')
    return result
  } catch (err) {
    db.exec('ROLLBACK')
    throw err
  }
}

function readStringField(row: Record<string, unknown>, field: string): string {
  const value = row[field]
  if (typeof value !== 'string') {
    throw new Error(`Expected string column "${field}"`)
  }
  return value
}

function readNumberField(row: Record<string, unknown>, field: string): number {
  const value = row[field]
  if (typeof value !== 'number') {
    throw new Error(`Expected number column "${field}"`)
  }
  return value
}

function replacePathChunks(
  db: DatabaseSync,
  deletePathStmt: StatementSync,
  insertChunkStmt: StatementSync,
  source: Source,
  path: string,
  version: string,
  chunks: ReturnType<typeof chunkFile>,
): void {
  const role = roleFor(source.config, path)
  inTransaction(db, () => {
    deletePathStmt.run(source.id, path)
    for (const chunk of chunks) {
      insertChunkStmt.run(
        source.id,
        path,
        chunk.startLine,
        chunk.endLine,
        version,
        role,
        chunk.heading,
        chunk.text,
      )
    }
  })
}

/**
 * Checks whether `path` is eligible to be indexed for `source` without calling
 * `source.list()` for the entire tree. Verifies include/ignore globs and probes
 * readability via `source.read()`, which enforces path safety, regular-file,
 * size-limit and binary checks, and refuses any path `list()` would leave out
 * (for git sources, gitignored files), so the watcher and a full index agree.
 */
export async function isIndexable(source: Source, path: string): Promise<boolean> {
  if (!isRefablePath(path) || !isIncluded(source.config, path)) {
    return false
  }
  if (source.kind === 'folder') {
    const segments = path.split('/')
    if (segments.slice(0, -1).some((seg) => FOLDER_SKIPPED_DIRS.has(seg))) {
      return false
    }
  }
  try {
    await source.read(path)
    return true
  } catch {
    return false
  }
}

export async function indexSource(db: DatabaseSync, source: Source): Promise<IndexStats> {
  assertSourceExists(db, source.id)
  return whileSourceExists(db, source.id, () => indexListedPaths(db, source))
}

async function indexListedPaths(db: DatabaseSync, source: Source): Promise<IndexStats> {
  const entries = await source.list()

  const storedVersions = new Map<string, string>()
  const versionRows = db
    .prepare('SELECT path, MIN(version) AS version FROM chunks WHERE source_id = ? GROUP BY path')
    .all(source.id)
  for (const row of versionRows) {
    storedVersions.set(readStringField(row, 'path'), readStringField(row, 'version'))
  }

  const deletePathStmt = db.prepare('DELETE FROM chunks WHERE source_id = ? AND path = ?')
  const insertChunkStmt = db.prepare(
    `INSERT INTO chunks (source_id, path, start_line, end_line, version, role, heading, text)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  )

  let added = 0
  let updated = 0
  let removed = 0
  let unchanged = 0

  const listedPaths = new Set<string>()

  for (const entry of entries) {
    // A path no ref can name (`notes#bad`) couldn't be cited or opened, and would break search.
    if (!isRefablePath(entry.path)) continue
    // Get version BEFORE reading text so a concurrent edit causes a re-index next time
    // rather than storing a stale version for newer content.
    let version: string
    try {
      version = indexVersion(await source.version(entry.path))
    } catch (err) {
      if (isEnoent(err)) {
        continue
      }
      throw err
    }

    listedPaths.add(entry.path)

    const storedVersion = storedVersions.get(entry.path)
    if (storedVersion === version) {
      unchanged += 1
      continue
    }

    let text: string
    try {
      text = await source.read(entry.path)
    } catch (err) {
      if (isEnoent(err)) {
        listedPaths.delete(entry.path)
        continue
      }
      throw err
    }

    const fileChunks = chunkFile(entry.path, text)
    if (fileChunks.length === 0) {
      // With the current schema (versions live on chunks), empty files have no row to record
      // their version; skip new empty files and drop old chunks if an indexed file became empty.
      if (storedVersion !== undefined) {
        inTransaction(db, () => {
          deletePathStmt.run(source.id, entry.path)
        })
        removed += 1
      }
      continue
    }

    replacePathChunks(db, deletePathStmt, insertChunkStmt, source, entry.path, version, fileChunks)
    if (storedVersion === undefined) {
      added += 1
    } else {
      updated += 1
    }
  }

  for (const storedPath of storedVersions.keys()) {
    if (!listedPaths.has(storedPath)) {
      inTransaction(db, () => {
        deletePathStmt.run(source.id, storedPath)
      })
      removed += 1
    }
  }

  db.prepare('UPDATE sources SET last_indexed_at = ? WHERE id = ?').run(
    new Date().toISOString(),
    source.id,
  )

  const countRow = db
    .prepare('SELECT COUNT(*) AS count FROM chunks WHERE source_id = ?')
    .get(source.id)
  const chunks = countRow ? readNumberField(countRow, 'count') : 0

  return { added, updated, removed, unchanged, chunks }
}

export async function indexPath(
  db: DatabaseSync,
  source: Source,
  path: string,
): Promise<'added' | 'updated' | 'removed' | 'unchanged'> {
  assertSourceExists(db, source.id)
  return whileSourceExists(db, source.id, () => indexOnePath(db, source, path))
}

async function indexOnePath(
  db: DatabaseSync,
  source: Source,
  path: string,
): Promise<'added' | 'updated' | 'removed' | 'unchanged'> {
  const existingRow = db
    .prepare('SELECT version FROM chunks WHERE source_id = ? AND path = ? LIMIT 1')
    .get(source.id, path)
  const existingVersion = existingRow ? readStringField(existingRow, 'version') : undefined

  const deletePathStmt = db.prepare('DELETE FROM chunks WHERE source_id = ? AND path = ?')

  const removeExisting = (): 'removed' | 'unchanged' => {
    if (existingVersion === undefined) {
      return 'unchanged'
    }
    inTransaction(db, () => {
      deletePathStmt.run(source.id, path)
    })
    return 'removed'
  }

  if (!(await isIndexable(source, path))) {
    return removeExisting()
  }

  // Get version BEFORE reading text so a concurrent edit triggers a re-index later.
  let version: string
  try {
    version = indexVersion(await source.version(path))
  } catch {
    return removeExisting()
  }

  if (existingVersion === version) {
    return 'unchanged'
  }

  let text: string
  try {
    text = await source.read(path)
  } catch {
    return removeExisting()
  }

  const fileChunks = chunkFile(path, text)
  if (fileChunks.length === 0) {
    return removeExisting()
  }

  const insertChunkStmt = db.prepare(
    `INSERT INTO chunks (source_id, path, start_line, end_line, version, role, heading, text)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  )

  replacePathChunks(db, deletePathStmt, insertChunkStmt, source, path, version, fileChunks)
  return existingVersion === undefined ? 'added' : 'updated'
}
