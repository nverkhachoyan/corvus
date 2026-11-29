import { readdirSync, readFileSync } from 'node:fs'
import type { DatabaseSync } from 'node:sqlite'
import { titleFromText } from '../chat/title.ts'

interface MigrationFile {
  number: number
  filename: string
}

export function migrate(
  db: DatabaseSync,
  migrationsDir: URL = new URL('./migrations/', import.meta.url),
): void {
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

  const userVersionRow = db.prepare('PRAGMA user_version').get()
  let currentVersion = 0
  if (
    userVersionRow &&
    typeof userVersionRow === 'object' &&
    'user_version' in userVersionRow &&
    typeof userVersionRow.user_version === 'number'
  ) {
    currentVersion = userVersionRow.user_version
  }

  const pending = migrationFiles.filter((m) => m.number > currentVersion)
  if (pending.length === 0) return

  // Data fixes in SQL can title chats exactly as the app does.
  db.function('title_from_text', { deterministic: true }, (text) =>
    typeof text === 'string' ? titleFromText(text) : null,
  )

  // A migration may rebuild a table (SQLite can't alter a CHECK), and with foreign keys on,
  // dropping the old table would cascade into the rows that reference it. So they run with
  // foreign keys off, as SQLite recommends, and are checked before each commit.
  const foreignKeys = readPragmaNumber(db, 'foreign_keys') === 1
  if (foreignKeys) db.exec('PRAGMA foreign_keys = OFF')
  try {
    for (const m of pending) {
      const sql = readFileSync(new URL(m.filename, migrationsDir), 'utf-8')
      db.exec('BEGIN')
      try {
        db.exec(sql)
        const violation = db.prepare('PRAGMA foreign_key_check').get()
        if (violation) {
          throw new Error(`${m.filename} left a broken foreign key: ${JSON.stringify(violation)}`)
        }
        db.exec(`PRAGMA user_version = ${m.number}`)
        db.exec('COMMIT')
      } catch (error) {
        db.exec('ROLLBACK')
        throw error
      }
    }
  } finally {
    if (foreignKeys) db.exec('PRAGMA foreign_keys = ON')
  }
}

function readPragmaNumber(db: DatabaseSync, name: string): number | null {
  const row = db.prepare(`PRAGMA ${name}`).get()
  if (row && typeof row === 'object' && name in row) {
    const value: unknown = Reflect.get(row, name)
    if (typeof value === 'number') return value
  }
  return null
}
