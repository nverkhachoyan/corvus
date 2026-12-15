import { execFile } from 'node:child_process'
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { pathToFileURL } from 'node:url'
import { promisify } from 'node:util'
import { afterEach, describe, expect, it } from 'vitest'
import { backupsDirFor, enableWal, openDb } from './db.ts'
import { migrate } from './migrate.ts'

const run = promisify(execFile)
const MIGRATIONS_DIR = new URL('./migrations/', import.meta.url)
const MIGRATIONS = readdirSync(MIGRATIONS_DIR)
  .filter((name) => name.endsWith('.sql'))
  .sort()
const LATEST = MIGRATIONS.length
const OLD = LATEST - 3

const dirs: string[] = []
function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'corvus-db-'))
  dirs.push(dir)
  return dir
}

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

function userVersion(path: string): number {
  const db = new DatabaseSync(path, { readOnly: true })
  try {
    const row = db.prepare('PRAGMA user_version').get() as { user_version: number }
    return row.user_version
  } finally {
    db.close()
  }
}

function sourceIds(path: string): string[] {
  const db = new DatabaseSync(path, { readOnly: true })
  try {
    return (db.prepare('SELECT id FROM sources ORDER BY id').all() as { id: string }[]).map(
      (row) => row.id,
    )
  } finally {
    db.close()
  }
}

// A data directory whose database stopped at schema version OLD, holding one source.
function olderDataDir(): string {
  const oldMigrations = tempDir()
  for (const name of MIGRATIONS.slice(0, OLD)) {
    copyFileSync(new URL(name, MIGRATIONS_DIR), join(oldMigrations, name))
  }
  const dataDir = tempDir()
  const db = new DatabaseSync(join(dataDir, 'corvus.db'))
  db.exec('PRAGMA journal_mode = WAL')
  migrate(db, pathToFileURL(`${oldMigrations}/`))
  db.prepare("INSERT INTO sources (id, kind, root_path) VALUES ('notes', 'folder', '/n')").run()
  db.close()
  return dataDir
}

function snapshots(dataDir: string): string[] {
  const dir = backupsDirFor(dataDir)
  return existsSync(dir) ? readdirSync(dir).sort() : []
}

async function openFromProcesses(dataDir: string, count: number): Promise<void> {
  const script =
    `import { openDb } from ${JSON.stringify(new URL('./db.ts', import.meta.url).href)}\n` +
    `openDb(${JSON.stringify(dataDir)}).close()`
  await Promise.all(
    Array.from({ length: count }, () =>
      run(process.execPath, ['--no-warnings', '--input-type=module', '-e', script]),
    ),
  )
}

describe('openDb', () => {
  it('opens one fresh data directory from several processes at once', async () => {
    const dataDir = tempDir()
    await openFromProcesses(dataDir, 6)
    expect(userVersion(join(dataDir, 'corvus.db'))).toBe(LATEST)
    expect(snapshots(dataDir)).toEqual([])
  }, 60_000)

  it('retries switching to WAL while another process holds the lock, and gives up in the end', () => {
    const locked = new Error('database is locked')
    let calls = 0
    enableWal({
      exec: () => {
        calls += 1
        if (calls < 3) throw locked
      },
    })
    expect(calls).toBe(3)

    calls = 0
    expect(() =>
      enableWal(
        {
          exec: () => {
            calls += 1
            throw locked
          },
        },
        2,
      ),
    ).toThrow('database is locked')
    expect(calls).toBe(2)

    expect(() =>
      enableWal({
        exec: () => {
          throw new Error('disk I/O error')
        },
      }),
    ).toThrow('disk I/O error')
  })

  it('upgrades an older database once when several processes open it at once', async () => {
    const dataDir = olderDataDir()
    await openFromProcesses(dataDir, 6)
    expect(userVersion(join(dataDir, 'corvus.db'))).toBe(LATEST)
    expect(sourceIds(join(dataDir, 'corvus.db'))).toEqual(['notes'])
    const saved = snapshots(dataDir)
    expect(saved).toHaveLength(1)
    expect(saved[0]).toMatch(new RegExp(`^corvus-v${OLD}-.*\\.db$`))
  }, 60_000)

  it('saves a copy of the database as it was before upgrading it', () => {
    const dataDir = olderDataDir()
    const reported: string[] = []
    openDb(dataDir, (path) => reported.push(path)).close()

    expect(reported).toHaveLength(1)
    const [saved = ''] = reported
    expect(saved.startsWith(backupsDirFor(dataDir))).toBe(true)
    expect(userVersion(saved)).toBe(OLD)
    expect(sourceIds(saved)).toEqual(['notes'])
    expect(userVersion(join(dataDir, 'corvus.db'))).toBe(LATEST)

    openDb(dataDir, (path) => reported.push(path)).close()
    expect(reported).toHaveLength(1)
  })

  it('makes no copy of a new database', () => {
    const dataDir = tempDir()
    const reported: string[] = []
    openDb(dataDir, (path) => reported.push(path)).close()
    expect(reported).toEqual([])
    expect(snapshots(dataDir)).toEqual([])
  })

  it('keeps the newest three copies and leaves other files alone', () => {
    const dataDir = olderDataDir()
    const backups = backupsDirFor(dataDir)
    mkdirSync(backups)
    const older = [
      'corvus-v20-2026-01-01T00-00-00-000Z.db',
      'corvus-v21-2026-02-01T00-00-00-000Z.db',
      'corvus-v9-2026-03-01T00-00-00-000Z.db',
    ]
    for (const name of [...older, 'mine.db']) writeFileSync(join(backups, name), '')

    let saved = ''
    openDb(dataDir, (path) => {
      saved = path
    }).close()

    expect(snapshots(dataDir)).toEqual(
      [older[1], older[2], 'mine.db', saved.slice(backups.length + 1)].sort(),
    )
  })

  it('leaves the database unchanged when the copy cannot be saved', () => {
    const dataDir = olderDataDir()
    writeFileSync(backupsDirFor(dataDir), 'not a folder')

    expect(() => openDb(dataDir)).toThrow(
      `Couldn't save a copy of the database in ${backupsDirFor(dataDir)} before upgrading it`,
    )
    expect(userVersion(join(dataDir, 'corvus.db'))).toBe(OLD)
    expect(sourceIds(join(dataDir, 'corvus.db'))).toEqual(['notes'])
  })
})
