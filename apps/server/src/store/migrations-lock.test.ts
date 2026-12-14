import { createHash } from 'node:crypto'
import { readdirSync, readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const MIGRATIONS_DIR = new URL('./migrations/', import.meta.url)
const LOCK_FILE = new URL('./migrations.sha256', import.meta.url)

// Hashed with LF line endings so a CRLF checkout doesn't read as an edit.
function hashMigration(name: string): string {
  const text = readFileSync(new URL(name, MIGRATIONS_DIR), 'utf8').replaceAll('\r\n', '\n')
  return createHash('sha256').update(text).digest('hex')
}

function readLock(): Map<string, string> {
  const locked = new Map<string, string>()
  for (const line of readFileSync(LOCK_FILE, 'utf8').split(/\r?\n/)) {
    if (line.trim() === '') continue
    const match = /^([0-9a-f]{64}) [ *](\S+\.sql)$/.exec(line)
    if (!match?.[1] || !match[2]) throw new Error(`Malformed line in migrations.sha256: ${line}`)
    locked.set(match[2], match[1])
  }
  return locked
}

describe('migrations.sha256', () => {
  const files = readdirSync(MIGRATIONS_DIR)
    .filter((name) => name.endsWith('.sql'))
    .sort()
  const locked = readLock()

  it('keeps every merged migration exactly as it was', () => {
    const problems: string[] = []
    for (const [name, hash] of locked) {
      if (!files.includes(name)) {
        problems.push(`${name} is locked but missing.`)
      } else if (hashMigration(name) !== hash) {
        problems.push(`${name} changed after it was locked.`)
      }
    }
    expect(
      problems,
      'A database that already ran a migration never runs it again, so editing or removing one ' +
        'splits old and new databases. Restore it and add a new migration instead.',
    ).toEqual([])
  })

  it('lists every migration', () => {
    const missing = files
      .filter((name) => !locked.has(name))
      .map((name) => `${hashMigration(name)}  ${name}`)
    expect(
      missing,
      'Add these lines to apps/server/src/store/migrations.sha256; once listed, a migration is final',
    ).toEqual([])
  })
})
