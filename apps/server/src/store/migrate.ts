import { readdirSync, readFileSync } from 'node:fs'
import type { DatabaseSync } from 'node:sqlite'
import { titleFromText } from '../chat/title.ts'

interface MigrationFile {
  number: number
  filename: string
}

export type MigrateOptions = {
  // Runs while this connection holds the write lock, only when an existing database has
  // migrations to run, before the first of them.
  beforeUpgrade?: (fromVersion: number) => void
}

const MIGRATIONS_DIR = new URL('./migrations/', import.meta.url)

// Upgrades by other processes can take a while (a full-text index rebuild), so wait for them.
const UPGRADE_LOCK_TIMEOUT_MS = 120_000

export function migrate(
  db: DatabaseSync,
  migrationsDir: URL = MIGRATIONS_DIR,
  options: MigrateOptions = {},
): void {
  const migrationFiles = readMigrationFiles(migrationsDir)
  const latest = migrationFiles.at(-1)?.number ?? 0
  if (pendingFrom(db, latest) === null) return

  // Data fixes in SQL can title chats exactly as the app does.
  db.function('title_from_text', { deterministic: true }, (text) =>
    typeof text === 'string' ? titleFromText(text) : null,
  )

  // Foreign keys are off so a table rebuild doesn't cascade into referencing rows. One transaction
  // for all files: each commit waits for the disk, and a failed upgrade must change nothing.
  // IMMEDIATE takes the write lock before the version is read again, so two processes opening the
  // database at once never both run the same migrations.
  const foreignKeys = readPragmaNumber(db, 'foreign_keys') === 1
  const busyTimeout = readPragmaNumber(db, 'busy_timeout', 'timeout') ?? 0
  if (foreignKeys) db.exec('PRAGMA foreign_keys = OFF')
  db.exec(`PRAGMA busy_timeout = ${Math.max(busyTimeout, UPGRADE_LOCK_TIMEOUT_MS)}`)
  try {
    db.exec('BEGIN IMMEDIATE')
    try {
      const currentVersion = pendingFrom(db, latest)
      if (currentVersion === null) {
        db.exec('ROLLBACK')
        return
      }
      if (currentVersion > 0) options.beforeUpgrade?.(currentVersion)
      for (const m of migrationFiles.filter((file) => file.number > currentVersion)) {
        db.exec(readFileSync(new URL(m.filename, migrationsDir), 'utf-8'))
        const violation = db.prepare('PRAGMA foreign_key_check').get()
        if (violation) {
          throw new Error(`${m.filename} left a broken foreign key: ${JSON.stringify(violation)}`)
        }
        db.exec(`PRAGMA user_version = ${m.number}`)
      }
      db.exec('COMMIT')
    } catch (error) {
      if (db.isTransaction) db.exec('ROLLBACK')
      throw error
    }
  } finally {
    db.exec(`PRAGMA busy_timeout = ${busyTimeout}`)
    if (foreignKeys) db.exec('PRAGMA foreign_keys = ON')
  }
}

export function latestSchemaVersion(migrationsDir: URL = MIGRATIONS_DIR): number {
  return readMigrationFiles(migrationsDir).at(-1)?.number ?? 0
}

function readMigrationFiles(migrationsDir: URL): MigrationFile[] {
  const entries = readdirSync(migrationsDir)
  const sqlFiles = entries.filter((name) => name.endsWith('.sql'))

  const migrationFiles: MigrationFile[] = []
  for (const filename of sqlFiles) {
    const match = filename.match(/^(\d+)-.*\.sql$/)
    if (!match?.[1]) {
      throw new Error(`Invalid migration filename format: ${filename}`)
    }
    const number = Number.parseInt(match[1], 10)
    migrationFiles.push({ number, filename })
  }

  migrationFiles.sort((a, b) => a.number - b.number)

  for (let i = 0; i < migrationFiles.length; i++) {
    const current = migrationFiles[i]
    if (!current) continue
    const expected = i + 1
    if (i > 0) {
      const prev = migrationFiles[i - 1]
      if (prev && current.number === prev.number) {
        throw new Error(
          `Duplicate migration number: ${current.number} (${prev.filename} and ${current.filename})`,
        )
      }
    }
    if (current.number !== expected) {
      throw new Error(
        `Migration numbering gap: expected ${expected}, got ${current.number} (${current.filename})`,
      )
    }
  }

  return migrationFiles
}

// The schema version to upgrade from, or null when there is nothing to run.
function pendingFrom(db: DatabaseSync, latest: number): number | null {
  const currentVersion = readPragmaNumber(db, 'user_version') ?? 0
  if (currentVersion > latest) {
    throw new Error(
      `This database was last opened by a newer Corvus (schema version ${currentVersion}; this ` +
        `Corvus knows up to ${latest}), so it was left unchanged. Update Corvus, or set ` +
        'CORVUS_DATA_DIR to another directory.',
    )
  }
  return currentVersion < latest ? currentVersion : null
}

function readPragmaNumber(db: DatabaseSync, name: string, column = name): number | null {
  const row = db.prepare(`PRAGMA ${name}`).get()
  if (row && typeof row === 'object' && column in row) {
    const value: unknown = Reflect.get(row, column)
    if (typeof value === 'number') return value
  }
  return null
}
