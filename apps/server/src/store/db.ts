import { mkdirSync, readdirSync, renameSync, rmSync } from 'node:fs'
import { join } from 'node:path'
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
  db.exec('PRAGMA journal_mode = WAL')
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

export function openMemoryDb(): DatabaseSync {
  const db = new DatabaseSync(':memory:')
  db.exec('PRAGMA foreign_keys = ON')
  migrate(db)
  return db
}

// Called while the upgrading connection holds the write lock, so this separate reader copies the
// last committed state, before any migration ran.
function snapshot(dbPath: string, backupsDir: string, fromVersion: number): string {
  const stamp = new Date().toISOString().replace(/[:.]/g, '-')
  const target = join(backupsDir, `corvus-v${fromVersion}-${stamp}.db`)
  const partial = `${target}.partial`
  try {
    mkdirSync(backupsDir, { recursive: true })
    rmSync(partial, { force: true })
    const reader = new DatabaseSync(dbPath, { readOnly: true })
    try {
      reader.prepare('VACUUM INTO ?').run(partial)
    } finally {
      reader.close()
    }
    renameSync(partial, target)
  } catch (error) {
    try {
      rmSync(partial, { force: true })
    } catch {}
    const reason = error instanceof Error ? error.message : String(error)
    throw new Error(
      `Couldn't save a copy of the database in ${backupsDir} before upgrading it (${reason}), ` +
        'so it was left unchanged.',
    )
  }
  pruneSnapshots(backupsDir)
  return target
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
