import { execFile } from 'node:child_process'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { tempDir } from '@corvus/testing/server'
import { describe, expect, it } from 'vitest'
import { createNotebook, listNotebooks } from '../notebooks/notebooks.ts'
import { openDb } from '../store/db.ts'
import { latestSchemaVersion } from '../store/migrate.ts'

const CLI = fileURLToPath(new URL('../cli.ts', import.meta.url))
const LATEST = latestSchemaVersion()

type Result = { code: number; out: string; err: string }

// The real CLI process, so the test also shows `db` runs without the CLI's own connection.
async function corvus(dataDir: string, ...args: string[]): Promise<Result> {
  try {
    const { stdout, stderr } = await promisify(execFile)(
      process.execPath,
      ['--no-warnings', CLI, ...args],
      { env: { PATH: process.env.PATH ?? '', CORVUS_DATA_DIR: dataDir } },
    )
    return { code: 0, out: stdout, err: stderr }
  } catch (error) {
    if (error instanceof Error && 'code' in error && typeof error.code === 'number') {
      const stdout = 'stdout' in error ? String(error.stdout) : ''
      const stderr = 'stderr' in error ? String(error.stderr) : ''
      return { code: error.code, out: stdout, err: stderr }
    }
    throw error
  }
}

function notebookIds(dataDir: string): string[] {
  const db = openDb(dataDir)
  try {
    return listNotebooks(db)
      .map((n) => n.id)
      .sort()
  } finally {
    db.close()
  }
}

describe('corvus db', () => {
  it('backs up, lists and restores the database', async () => {
    const dataDir = join(await tempDir('corvus-cli-db-'), 'data')
    expect((await corvus(dataDir, 'db', 'backups')).out).toContain('No copies in')

    const db = openDb(dataDir)
    createNotebook(db, { id: 'physics', name: 'Physics' })
    db.close()

    const backup = await corvus(dataDir, 'db', 'backup')
    expect(backup.code).toBe(0)
    const copy = backup.out.match(/ to (\S+\.db)$/m)?.[1] ?? ''
    expect(copy).toContain(join(dataDir, 'backups'))
    expect(backup.out).toContain(`schema v${LATEST}`)

    const later = openDb(dataDir)
    createNotebook(later, { id: 'chemistry', name: 'Chemistry' })
    later.close()

    const listed = await corvus(dataDir, 'db', 'backups')
    const line = listed.out.split('\n').find((l) => l.endsWith(copy))
    expect(line).toContain(` v${LATEST} `)

    const unconfirmed = await corvus(dataDir, 'db', 'restore', copy)
    expect(unconfirmed.code).toBe(1)
    expect(unconfirmed.err).toContain('Run again with --yes')
    expect(notebookIds(dataDir)).toEqual(['chemistry', 'default', 'physics'])

    const restored = await corvus(dataDir, 'db', 'restore', copy, '--yes')
    expect(restored.code).toBe(0)
    expect(restored.out).toContain('Saved the database it replaced to')
    expect(restored.out).toContain(`Restored ${copy} (schema v${LATEST}).`)
    expect(notebookIds(dataDir)).toEqual(['default', 'physics'])
  }, 30_000)

  it('explains bad input', async () => {
    const dataDir = join(await tempDir('corvus-cli-db-'), 'data')
    expect(await corvus(dataDir, 'db', 'restore')).toMatchObject({ code: 2 })
    expect(await corvus(dataDir, 'db', 'nonsense')).toMatchObject({ code: 2 })
    const missing = await corvus(dataDir, 'db', 'restore', join(dataDir, 'nope.db'), '--yes')
    expect(missing.code).toBe(1)
    expect(missing.err).toContain('No such file')
    expect((await corvus(dataDir, 'db', 'backup')).err).toContain('There is no database')
  }, 30_000)
})
