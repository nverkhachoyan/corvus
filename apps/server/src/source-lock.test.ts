import { spawn } from 'node:child_process'
import { appendFileSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { hostname, tmpdir } from 'node:os'
import { join } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it } from 'vitest'
import { STALE_LOCK_MS, withSourceLock } from './source-lock.ts'
import { openDb, openMemoryDb } from './store/db.ts'

function gate() {
  const { promise, resolve } = Promise.withResolvers<void>()
  return { promise, open: () => resolve() }
}

const dirs: string[] = []
const dbs: DatabaseSync[] = []

function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'corvus-lock-'))
  dirs.push(dir)
  return dir
}

function memoryDb(): DatabaseSync {
  const db = openMemoryDb()
  dbs.push(db)
  return db
}

afterEach(() => {
  for (const db of dbs.splice(0)) db.close()
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

function lockRows(db: DatabaseSync): unknown[] {
  return db.prepare('SELECT source_id FROM source_locks').all()
}

function plantLock(db: DatabaseSync, id: string, row: { host: string; pid: number; at: number }) {
  db.prepare(
    'INSERT INTO source_locks (source_id, token, host, pid, heartbeat_ms) VALUES (?, ?, ?, ?, ?)',
  ).run(id, `${row.host}/${row.pid}/other`, row.host, row.pid, row.at)
}

// A dead process's pid on this machine: one that ran and exited.
async function deadPid(): Promise<number> {
  const child = spawn(process.execPath, ['-e', ''])
  await new Promise((resolve) => child.once('exit', resolve))
  if (child.pid === undefined) throw new Error('No pid for the child')
  return child.pid
}

describe('withSourceLock', () => {
  it('runs writes to one book one at a time, in the order they came', async () => {
    const db = memoryDb()
    const order: string[] = []
    const first = gate()
    const started = gate()
    const a = withSourceLock(db, 'bk', async () => {
      order.push('a start')
      started.open()
      await first.promise
      order.push('a end')
    })
    const b = withSourceLock(db, 'bk', async () => {
      order.push('b')
    })
    await started.promise
    expect(order).toEqual(['a start'])
    first.open()
    await Promise.all([a, b])
    expect(order).toEqual(['a start', 'a end', 'b'])
  })

  it("doesn't hold up another book", async () => {
    const db = memoryDb()
    const first = gate()
    const a = withSourceLock(db, 'one', () => first.promise)
    await expect(withSourceLock(db, 'two', async () => 'ran')).resolves.toBe('ran')
    first.open()
    await a
  })

  it('lets a write that already holds the lock take it again', async () => {
    const db = memoryDb()
    await expect(
      withSourceLock(db, 'bk', () => withSourceLock(db, 'bk', async () => 'nested')),
    ).resolves.toBe('nested')
  })

  it('lets the next write run after one fails, and leaves no lock behind', async () => {
    const db = memoryDb()
    await expect(
      withSourceLock(db, 'bk', async () => {
        throw new Error('broke')
      }),
    ).rejects.toThrow('broke')
    expect(lockRows(db)).toEqual([])
    await expect(withSourceLock(db, 'bk', async () => 'next')).resolves.toBe('next')
    expect(lockRows(db)).toEqual([])
  })

  it('holds the lock in the database while the write runs', async () => {
    const db = memoryDb()
    await withSourceLock(db, 'bk', async () => {
      expect(lockRows(db)).toEqual([{ source_id: 'bk' }])
    })
  })

  it('waits for a live holder in another process', async () => {
    const db = memoryDb()
    plantLock(db, 'bk', { host: 'elsewhere', pid: 1, at: Date.now() })
    let ran = false
    const write = withSourceLock(db, 'bk', async () => {
      ran = true
    })
    await new Promise((resolve) => setTimeout(resolve, 200))
    expect(ran).toBe(false)
    db.prepare('DELETE FROM source_locks').run()
    await write
    expect(ran).toBe(true)
  })

  it('takes over a lock whose holder died or stopped refreshing it', async () => {
    const db = memoryDb()
    plantLock(db, 'gone', { host: hostname(), pid: await deadPid(), at: Date.now() })
    await expect(withSourceLock(db, 'gone', async () => 'ran')).resolves.toBe('ran')

    plantLock(db, 'quiet', { host: 'elsewhere', pid: 1, at: Date.now() - STALE_LOCK_MS - 1 })
    await expect(withSourceLock(db, 'quiet', async () => 'ran')).resolves.toBe('ran')
    expect(lockRows(db)).toEqual([])
  })

  it('makes a write in another process wait for this one', async () => {
    const dataDir = tempDir()
    const log = join(dataDir, 'order.log')
    const db = openDb(dataDir)
    dbs.push(db)
    const script =
      `import { appendFileSync } from 'node:fs'\n` +
      `import { withSourceLock } from ${JSON.stringify(new URL('./source-lock.ts', import.meta.url).href)}\n` +
      `import { openDb } from ${JSON.stringify(new URL('./store/db.ts', import.meta.url).href)}\n` +
      `const db = openDb(${JSON.stringify(dataDir)})\n` +
      `console.log('waiting')\n` +
      `await withSourceLock(db, 'bk', async () => { appendFileSync(${JSON.stringify(log)}, 'other\\n') })\n` +
      `db.close()\n`

    const first = gate()
    const child = await withSourceLock(db, 'bk', async () => {
      appendFileSync(log, 'this start\n')
      const proc = spawn(process.execPath, ['--no-warnings', '--input-type=module', '-e', script])
      const exited = new Promise<number | null>((resolve) => proc.once('exit', resolve))
      void exited.then(first.open)
      proc.stdout.on('data', (chunk: Buffer) => {
        if (chunk.toString().includes('waiting')) first.open()
      })
      await first.promise
      await new Promise((resolve) => setTimeout(resolve, 500))
      appendFileSync(log, 'this end\n')
      return { exited }
    })

    expect(await child.exited).toBe(0)
    expect(readFileSync(log, 'utf8')).toBe('this start\nthis end\nother\n')
  }, 30_000)
})
