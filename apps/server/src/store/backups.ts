import { existsSync, mkdirSync, readdirSync, realpathSync, renameSync, statSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { backup, DatabaseSync } from 'node:sqlite'
import { backupsDirFor, copyDatabase, timeStamp } from './db.ts'
import { latestSchemaVersion } from './migrate.ts'

export type BackupCopy = {
  path: string
  schemaVersion: number | null
  bytes: number
  modifiedAt: Date
}

export type RestoreResult = {
  restoredVersion: number
  latestVersion: number
  // Where the database that was replaced went; null when there was none.
  saved: string | null
}

const IN_USE_WAIT_MS = 2000

export function databasePathFor(dataDir: string): string {
  return join(dataDir, 'corvus.db')
}

export function saveBackup(dataDir: string, to?: string): { path: string; schemaVersion: number } {
  const live = databasePathFor(dataDir)
  if (!existsSync(live)) throw new Error(`There is no database in ${dataDir} to copy.`)
  const target = to === undefined ? undefined : resolve(to)
  if (target !== undefined && existsSync(target)) {
    throw new Error(`${target} already exists; choose a new file name.`)
  }
  const schemaVersion = readSchemaVersion(live)
  const path =
    target ?? join(backupsDirFor(dataDir), `corvus-v${schemaVersion}-${timeStamp()}-manual.db`)
  copyDatabase(live, path)
  return { path, schemaVersion }
}

export function listBackups(dataDir: string): BackupCopy[] {
  const dir = backupsDirFor(dataDir)
  if (!existsSync(dir)) return []
  return readdirSync(dir)
    .filter((name) => name.endsWith('.db'))
    .map((name) => ({ path: join(dir, name), stat: statSync(join(dir, name)) }))
    .filter(({ stat }) => stat.isFile())
    .map(({ path, stat }) => {
      let schemaVersion: number | null = null
      try {
        schemaVersion = readSchemaVersion(path)
      } catch {}
      return { path, schemaVersion, bytes: stat.size, modifiedAt: stat.mtime }
    })
    .sort((a, b) => b.modifiedAt.getTime() - a.modifiedAt.getTime())
}

// Reads and checks a copy before anything is replaced: it must be a whole Corvus database that
// this Corvus can open.
export function checkBackup(copyPath: string): number {
  const path = resolve(copyPath)
  if (!existsSync(path) || !statSync(path).isFile()) throw new Error(`No such file: ${path}`)
  let db: DatabaseSync
  try {
    db = new DatabaseSync(path, { readOnly: true })
  } catch (error) {
    throw new Error(`Couldn't open ${path} as a database (${reason(error)}).`)
  }
  try {
    let check: string
    try {
      check = String(Object.values(db.prepare('PRAGMA quick_check').get() ?? {})[0] ?? '')
    } catch (error) {
      throw new Error(`${path} isn't a SQLite database (${reason(error)}).`)
    }
    if (check !== 'ok') throw new Error(`${path} is damaged; SQLite's check found: ${check}`)
    const version = pragmaNumber(db, 'user_version')
    const hasNotebooks = db
      .prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'notebooks'")
      .get()
    if (version < 1 || !hasNotebooks) throw new Error(`${path} isn't a Corvus database.`)
    const latest = latestSchemaVersion()
    if (version > latest) {
      throw new Error(
        `${path} was made by a newer Corvus (schema version ${version}; this Corvus knows up to ` +
          `${latest}). Restore it with that Corvus or a newer one.`,
      )
    }
    return version
  } finally {
    db.close()
  }
}

export async function restoreBackup(dataDir: string, copyPath: string): Promise<RestoreResult> {
  const copy = resolve(copyPath)
  const live = databasePathFor(dataDir)
  if (existsSync(live) && realpathSync(live) === realpathSync(copy)) {
    throw new Error(`${copy} is the database itself; choose a copy.`)
  }
  const restoredVersion = checkBackup(copy)
  const saved = existsSync(live) ? setAside(dataDir, live) : null

  const source = new DatabaseSync(copy, { readOnly: true })
  try {
    // Through SQLite rather than a file copy, so it takes the database's locks and no stale
    // -wal file can be replayed over the restored pages.
    await backup(source, live, { rate: 2 ** 31 - 1 })
  } finally {
    source.close()
  }
  return { restoredVersion, latestVersion: latestSchemaVersion(), saved }
}

// Saves the database about to be replaced, after making sure no other process has it open.
// Leaving WAL needs every other connection closed, so a refused switch means one is still open.
function setAside(dataDir: string, live: string): string {
  const stamp = timeStamp()
  const db = new DatabaseSync(live)
  let version: number
  try {
    db.exec(`PRAGMA busy_timeout = ${IN_USE_WAIT_MS}`)
    let mode: string
    try {
      mode = String(Object.values(db.prepare('PRAGMA journal_mode = DELETE').get() ?? {})[0])
      version = pragmaNumber(db, 'user_version')
    } catch (error) {
      if (/database is (locked|busy)/i.test(reason(error))) throw inUse(dataDir)
      return moveUnreadable(dataDir, live, stamp)
    }
    if (mode !== 'delete') throw inUse(dataDir)
  } finally {
    db.close()
  }
  const target = join(backupsDirFor(dataDir), `corvus-v${version}-${stamp}-before-restore.db`)
  try {
    copyDatabase(live, target)
    return target
  } catch {
    return moveUnreadable(dataDir, live, stamp)
  }
}

// A database SQLite can't read or copy is moved out whole, with its journal files, so nothing is
// lost and no leftover journal is replayed into the restored database.
function moveUnreadable(dataDir: string, live: string, stamp: string): string {
  const target = join(backupsDirFor(dataDir), `corvus-unreadable-${stamp}.db`)
  mkdirSync(backupsDirFor(dataDir), { recursive: true })
  for (const suffix of ['', '-wal', '-shm', '-journal']) {
    if (existsSync(live + suffix)) renameSync(live + suffix, target + suffix)
  }
  return target
}

function inUse(dataDir: string): Error {
  return new Error(
    `Another process has the database in ${dataDir} open. Stop corvus serve, any chat whose ` +
      'agent is still answering (it runs corvus mcp) and other corvus commands, then try again.',
  )
}

function readSchemaVersion(path: string): number {
  const db = new DatabaseSync(path, { readOnly: true })
  try {
    return pragmaNumber(db, 'user_version')
  } finally {
    db.close()
  }
}

function pragmaNumber(db: DatabaseSync, name: string): number {
  const value = Object.values(db.prepare(`PRAGMA ${name}`).get() ?? {})[0]
  return typeof value === 'number' ? value : 0
}

function reason(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}
