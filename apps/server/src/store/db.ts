import { mkdirSync, readdirSync, renameSync, rmSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { migrate } from './migrate.ts'

const KEPT_SNAPSHOTS = 3
const SNAPSHOT_NAME = /^corvus-v\d+-[\dTZ-]+\.db$/

export function backupsDirFor(dataDir: string): string {
  return join(dataDir, 'backups')
}

export function openDb(dataDir: string, onSnapshot?: (path: string) => void): DatabaseSync {
  mkdirSync(dataDir, { recursive: true })
  const dbPath = join(dataDir, 'corvus.db')
  const db = new DatabaseSync(dbPath)
  // Set first, so a process meeting another one's lock waits instead of failing.
  db.exec('PRAGMA busy_timeout = 5000')
  try {
    enableWal(db)
  } catch (error) {
    db.close()
    throw error
  }
  db.exec('PRAGMA foreign_keys = ON')
  try {
    migrate(db, undefined, {
      beforeUpgrade: (fromVersion) => {
        const saved = snapshot(dbPath, backupsDirFor(dataDir), fromVersion)
        onSnapshot?.(saved)
      },
    })
  } catch (error) {
    db.close()
    throw error
  }
  return db
}

const WAL_ATTEMPTS = 20
const pause = new Int32Array(new SharedArrayBuffer(4))

// Switching a new file to WAL can fail at once with "database is locked" while another process
// switches it too, without waiting out busy_timeout, so it is retried.
export function enableWal(db: Pick<DatabaseSync, 'exec'>, attempts = WAL_ATTEMPTS): void {
  for (let attempt = 1; ; attempt++) {
    try {
      db.exec('PRAGMA journal_mode = WAL')
      return
    } catch (error) {
      const locked = error instanceof Error && /database is (locked|busy)/i.test(error.message)
      if (!locked || attempt >= attempts) throw error
      Atomics.wait(pause, 0, 0, 25 * attempt)
    }
  }
}

export function openMemoryDb(): DatabaseSync {
  const db = new DatabaseSync(':memory:')
  db.exec('PRAGMA foreign_keys = ON')
  migrate(db)
  return db
}

// Called while the upgrading connection holds the write lock, so the separate reader in
// copyDatabase copies the last committed state, before any migration ran.
function snapshot(dbPath: string, backupsDir: string, fromVersion: number): string {
  const target = join(backupsDir, `corvus-v${fromVersion}-${timeStamp()}.db`)
  try {
    copyDatabase(dbPath, target)
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error)
    throw new Error(
      `Couldn't save a copy of the database in ${backupsDir} before upgrading it (${reason}), ` +
        'so it was left unchanged.',
    )
  }
  pruneSnapshots(backupsDir)
  return target
}

export function timeStamp(at = new Date()): string {
  return at.toISOString().replace(/[:.]/g, '-')
}

// A consistent copy, safe while other processes write: VACUUM INTO from a read-only connection,
// written beside the target and renamed, so a failed copy never leaves a half-written file.
export function copyDatabase(dbPath: string, target: string): void {
  const partial = `${target}.partial`
  try {
    mkdirSync(dirname(target), { recursive: true })
    rmSync(partial, { force: true })
    const reader = new DatabaseSync(dbPath, { readOnly: true })
    try {
      reader.exec('PRAGMA busy_timeout = 5000')
      reader.prepare('VACUUM INTO ?').run(partial)
    } finally {
      reader.close()
    }
    renameSync(partial, target)
  } catch (error) {
    try {
      rmSync(partial, { force: true })
    } catch {}
    throw error
  }
}

function pruneSnapshots(backupsDir: string): void {
  const snapshots = readdirSync(backupsDir)
    .filter((name) => SNAPSHOT_NAME.test(name))
    .sort((a, b) => snapshotTime(a).localeCompare(snapshotTime(b)))
  for (const name of snapshots.slice(0, -KEPT_SNAPSHOTS)) {
    rmSync(join(backupsDir, name), { force: true })
  }
}

function snapshotTime(name: string): string {
  return name.slice(name.indexOf('-', 'corvus-v'.length) + 1)
}
