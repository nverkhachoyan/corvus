import { type ChildProcess, spawn } from 'node:child_process'
import {
  copyFileSync,
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { pathToFileURL } from 'node:url'
import { afterEach, describe, expect, it } from 'vitest'
import { createNotebook, listNotebooks } from '../notebooks/notebooks.ts'
import { checkBackup, databasePathFor, listBackups, restoreBackup, saveBackup } from './backups.ts'
import { backupsDirFor, openDb } from './db.ts'
import { latestSchemaVersion, migrate } from './migrate.ts'

const MIGRATIONS_DIR = new URL('./migrations/', import.meta.url)
const LATEST = latestSchemaVersion()

const dirs: string[] = []
const children: ChildProcess[] = []
function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'corvus-backups-'))
  dirs.push(dir)
  return dir
}

afterEach(() => {
  for (const child of children.splice(0)) child.kill()
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

function dataDirWith(...notebooks: string[]): string {
  const dataDir = tempDir()
  const db = openDb(dataDir)
  for (const id of notebooks) createNotebook(db, { id, name: id })
  db.close()
  return dataDir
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

function firstValue(row: object | undefined): number {
  return Number(Object.values(row ?? {})[0])
}

function userVersion(path: string): number {
  const db = new DatabaseSync(path, { readOnly: true })
  try {
    return firstValue(db.prepare('PRAGMA user_version').get())
  } finally {
    db.close()
  }
}

// A real second process with the database open, as `corvus serve` would have it.
async function holdOpen(dataDir: string): Promise<void> {
  const script =
    `import { openDb } from ${JSON.stringify(new URL('./db.ts', import.meta.url).href)}\n` +
    `const db = openDb(${JSON.stringify(dataDir)})\n` +
    "process.stdout.write('ready\\n')\n" +
    'process.stdin.resume()\n' +
    "process.stdin.on('end', () => db.close())"
  const child = spawn(process.execPath, ['--no-warnings', '--input-type=module', '-e', script])
  children.push(child)
  await new Promise<void>((resolve, reject) => {
    child.stdout.on('data', (chunk: Buffer) => {
      if (chunk.toString().includes('ready')) resolve()
    })
    child.once('exit', (code) => reject(new Error(`holder exited with ${code}`)))
  })
}

describe('saveBackup', () => {
  it('copies the database while another connection is writing, into the backups folder', () => {
    const dataDir = dataDirWith('physics')
    const writer = openDb(dataDir)
    try {
      createNotebook(writer, { id: 'chemistry', name: 'Chemistry' })
      const saved = saveBackup(dataDir)
      expect(saved.schemaVersion).toBe(LATEST)
      expect(saved.path.startsWith(backupsDirFor(dataDir))).toBe(true)
      expect(saved.path).toMatch(new RegExp(`corvus-v${LATEST}-[\\dTZ-]+-manual\\.db$`))
      const copy = new DatabaseSync(saved.path, { readOnly: true })
      const ids = copy.prepare('SELECT id FROM notebooks ORDER BY id').all()
      copy.close()
      expect(ids.map((row) => row.id)).toEqual(['chemistry', 'default', 'physics'])
    } finally {
      writer.close()
    }
  })

  it('writes to a chosen file, and never over an existing one', () => {
    const dataDir = dataDirWith('physics')
    const to = join(tempDir(), 'before-exam.db')
    expect(saveBackup(dataDir, to).path).toBe(to)
    expect(checkBackup(to)).toBe(LATEST)
    expect(() => saveBackup(dataDir, to)).toThrow('already exists')
  })

  it('says so when there is no database yet', () => {
    expect(() => saveBackup(tempDir())).toThrow('There is no database')
  })
})

describe('listBackups', () => {
  it('lists the copies newest first, with their schema version', () => {
    const dataDir = dataDirWith('physics')
    const older = saveBackup(dataDir).path
    const newer = saveBackup(dataDir, join(backupsDirFor(dataDir), 'mine.db')).path
    writeFileSync(join(backupsDirFor(dataDir), 'notes.db'), 'not a database')
    writeFileSync(join(backupsDirFor(dataDir), 'readme.txt'), 'skipped')
    utimesSync(older, new Date('2026-01-01'), new Date('2026-01-01'))
    utimesSync(
      join(backupsDirFor(dataDir), 'notes.db'),
      new Date('2025-01-01'),
      new Date('2025-01-01'),
    )

    const copies = listBackups(dataDir)
    expect(copies.map((c) => c.path)).toEqual([
      newer,
      older,
      join(backupsDirFor(dataDir), 'notes.db'),
    ])
    expect(copies.map((c) => c.schemaVersion)).toEqual([LATEST, LATEST, null])
    expect(copies[0]?.bytes).toBeGreaterThan(0)
    expect(listBackups(tempDir())).toEqual([])
  })
})

describe('checkBackup', () => {
  it('refuses files that are not a Corvus database this Corvus can open', () => {
    const dir = tempDir()
    expect(() => checkBackup(join(dir, 'missing.db'))).toThrow('No such file')

    const text = join(dir, 'text.db')
    writeFileSync(text, 'hello, this is not SQLite at all '.repeat(200))
    expect(() => checkBackup(text)).toThrow("isn't a SQLite database")

    const other = join(dir, 'other.db')
    const db = new DatabaseSync(other)
    db.exec('CREATE TABLE things (id INTEGER); PRAGMA user_version = 3')
    db.close()
    expect(() => checkBackup(other)).toThrow("isn't a Corvus database")

    const newer = join(dir, 'newer.db')
    copyFileSync(saveBackup(dataDirWith('physics')).path, newer)
    const bump = new DatabaseSync(newer)
    bump.exec(`PRAGMA user_version = ${LATEST + 1}`)
    bump.close()
    expect(() => checkBackup(newer)).toThrow('made by a newer Corvus')
  })

  it('refuses a damaged copy', () => {
    const dataDir = dataDirWith('physics')
    const writer = openDb(dataDir)
    for (let i = 0; i < 400; i++) createNotebook(writer, { id: `nb-${i}`, name: 'x'.repeat(80) })
    writer.close()
    const copy = saveBackup(dataDir).path
    const info = new DatabaseSync(copy, { readOnly: true })
    const page = firstValue(
      info.prepare("SELECT rootpage FROM sqlite_master WHERE name = 'notebooks'").get(),
    )
    const pageSize = firstValue(info.prepare('PRAGMA page_size').get())
    info.close()
    const bytes = readFileSync(copy)
    bytes.fill(0xa5, (page - 1) * pageSize + 8, page * pageSize)
    writeFileSync(copy, bytes)
    expect(() => checkBackup(copy)).toThrow(/damaged|isn't a SQLite database/)
  })
})

describe('restoreBackup', () => {
  it('puts a copy back, saving the database it replaces first', async () => {
    const dataDir = dataDirWith('physics')
    const copy = saveBackup(dataDir).path
    const db = openDb(dataDir)
    createNotebook(db, { id: 'chemistry', name: 'Chemistry' })
    db.close()

    const result = await restoreBackup(dataDir, copy)
    expect(result).toMatchObject({ restoredVersion: LATEST, latestVersion: LATEST })
    expect(notebookIds(dataDir)).toEqual(['default', 'physics'])
    expect(result.saved).toMatch(new RegExp(`corvus-v${LATEST}-[\\dTZ-]+-before-restore\\.db$`))
    const saved = new DatabaseSync(result.saved ?? '', { readOnly: true })
    const ids = saved.prepare('SELECT id FROM notebooks ORDER BY id').all()
    saved.close()
    expect(ids.map((row) => row.id)).toEqual(['chemistry', 'default', 'physics'])
  })

  it('refuses while another process has the database open, and changes nothing', async () => {
    const dataDir = dataDirWith('physics')
    const copy = saveBackup(dataDir).path
    const db = openDb(dataDir)
    createNotebook(db, { id: 'chemistry', name: 'Chemistry' })
    db.close()
    await holdOpen(dataDir)

    await expect(restoreBackup(dataDir, copy)).rejects.toThrow('Another process has the database')
    expect(readdirSync(backupsDirFor(dataDir))).toHaveLength(1)
    expect(notebookIds(dataDir)).toEqual(['chemistry', 'default', 'physics'])
  }, 30_000)

  it('restores an older copy, which the next start upgrades', async () => {
    const oldMigrations = tempDir()
    const names = readdirSync(MIGRATIONS_DIR)
      .filter((n) => n.endsWith('.sql'))
      .sort()
    for (const name of names.slice(0, LATEST - 2)) {
      copyFileSync(new URL(name, MIGRATIONS_DIR), join(oldMigrations, name))
    }
    const copy = join(tempDir(), 'old.db')
    const old = new DatabaseSync(copy)
    migrate(old, pathToFileURL(`${oldMigrations}/`))
    old
      .prepare("INSERT INTO notebooks (id, name, created_at) VALUES ('history', 'History', ?)")
      .run(new Date().toISOString())
    old.close()

    const dataDir = dataDirWith('physics')
    const result = await restoreBackup(dataDir, copy)
    expect(result.restoredVersion).toBe(LATEST - 2)
    expect(userVersion(databasePathFor(dataDir))).toBe(LATEST - 2)
    expect(notebookIds(dataDir)).toEqual(['default', 'history'])
    expect(userVersion(databasePathFor(dataDir))).toBe(LATEST)
  })

  it('moves an unreadable database aside whole and restores over it', async () => {
    const dataDir = dataDirWith('physics')
    const copy = saveBackup(dataDir).path
    const live = databasePathFor(dataDir)
    rmSync(`${live}-wal`, { force: true })
    rmSync(`${live}-shm`, { force: true })
    writeFileSync(live, 'scrambled '.repeat(1000))

    const result = await restoreBackup(dataDir, copy)
    expect(result.saved).toMatch(/corvus-unreadable-[\dTZ-]+\.db$/)
    expect(existsSync(result.saved ?? '')).toBe(true)
    expect(notebookIds(dataDir)).toEqual(['default', 'physics'])
  })

  it('restores into an empty data directory', async () => {
    const copy = saveBackup(dataDirWith('physics')).path
    const dataDir = tempDir()
    const result = await restoreBackup(dataDir, copy)
    expect(result.saved).toBeNull()
    expect(notebookIds(dataDir)).toEqual(['default', 'physics'])
  })

  it('refuses the database itself and a bad copy before touching anything', async () => {
    const dataDir = dataDirWith('physics')
    await expect(restoreBackup(dataDir, databasePathFor(dataDir))).rejects.toThrow(
      'is the database itself',
    )
    const bad = join(tempDir(), 'bad.db')
    writeFileSync(bad, 'nope '.repeat(500))
    await expect(restoreBackup(dataDir, bad)).rejects.toThrow("isn't a SQLite database")
    expect(existsSync(backupsDirFor(dataDir))).toBe(false)
    expect(notebookIds(dataDir)).toEqual(['default', 'physics'])
  })
})
