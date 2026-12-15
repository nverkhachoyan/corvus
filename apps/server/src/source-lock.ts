import { AsyncLocalStorage } from 'node:async_hooks'
import { randomUUID } from 'node:crypto'
import { hostname } from 'node:os'
import type { DatabaseSync } from 'node:sqlite'
import { setTimeout as sleep } from 'node:timers/promises'

const tails = new Map<string, Promise<void>>()
const held = new AsyncLocalStorage<ReadonlySet<string>>()

const HOST = hostname()
const TOKEN = `${HOST}/${process.pid}/${randomUUID()}`
const HEARTBEAT_MS = 20_000
export const STALE_LOCK_MS = 120_000
const FIRST_WAIT_MS = 25
const LONGEST_WAIT_MS = 500

type LockRow = { token: string; host: string; pid: number; heartbeat_ms: number }

// Runs work on one source id one at a time: queued in this process, then held as a row in
// source_locks so other processes on the same database (serve beside a CLI command) wait too.
// Nested calls don't wait. Book writes read book.yaml and a chapter and write them back, and
// adding or removing a source owns its folder.
export async function withSourceLock<T>(
  db: DatabaseSync,
  id: string,
  fn: () => Promise<T>,
  signal?: AbortSignal,
): Promise<T> {
  const mine = held.getStore()
  if (mine?.has(id)) return fn()
  const before = tails.get(id) ?? Promise.resolve()
  const done = Promise.withResolvers<void>()
  const tail = before.then(() => done.promise)
  tails.set(id, tail)
  await before
  try {
    await acquire(db, id, signal)
    const heartbeat = setInterval(() => beat(db, id), HEARTBEAT_MS)
    heartbeat.unref()
    try {
      return await held.run(new Set([...(mine ?? []), id]), fn)
    } finally {
      clearInterval(heartbeat)
      release(db, id)
    }
  } finally {
    done.resolve()
    if (tails.get(id) === tail) tails.delete(id)
  }
}

// A signal stops a wait on another process's hold, which can last as long as its write does.
async function acquire(db: DatabaseSync, id: string, signal?: AbortSignal): Promise<void> {
  let wait = FIRST_WAIT_MS
  while (true) {
    signal?.throwIfAborted()
    if (tryAcquire(db, id)) return
    await sleep(wait, undefined, { signal })
    wait = Math.min(wait * 2, LONGEST_WAIT_MS)
  }
}

function tryAcquire(db: DatabaseSync, id: string): boolean {
  try {
    db.exec('BEGIN IMMEDIATE')
  } catch (err) {
    if (isBusy(err)) return false
    throw err
  }
  try {
    const now = Date.now()
    const found = db
      .prepare('SELECT token, host, pid, heartbeat_ms FROM source_locks WHERE source_id = ?')
      .get(id)
    if (found && !isStale(toLockRow(found), now)) {
      db.exec('COMMIT')
      return false
    }
    db.prepare(
      `INSERT INTO source_locks (source_id, token, host, pid, heartbeat_ms) VALUES (?, ?, ?, ?, ?)
       ON CONFLICT (source_id) DO UPDATE SET token = excluded.token, host = excluded.host,
         pid = excluded.pid, heartbeat_ms = excluded.heartbeat_ms`,
    ).run(id, TOKEN, HOST, process.pid, now)
    db.exec('COMMIT')
    return true
  } catch (err) {
    if (db.isTransaction) db.exec('ROLLBACK')
    if (isBusy(err)) return false
    throw err
  }
}

function toLockRow(row: Record<string, unknown>): LockRow {
  const { token, host, pid, heartbeat_ms } = row
  if (
    typeof token !== 'string' ||
    typeof host !== 'string' ||
    typeof pid !== 'number' ||
    typeof heartbeat_ms !== 'number'
  ) {
    throw new Error('Malformed source_locks row')
  }
  return { token, host, pid, heartbeat_ms }
}

// This process already holds the id in memory, so a row with its own token is one a failed
// release left behind.
function isStale(row: LockRow, now: number): boolean {
  if (row.token === TOKEN) return true
  if (now - row.heartbeat_ms > STALE_LOCK_MS) return true
  return row.host === HOST && !isAlive(row.pid)
}

function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch (err) {
    return err instanceof Error && 'code' in err && err.code === 'EPERM'
  }
}

// A missed heartbeat or release only delays another process until the row goes stale.
function beat(db: DatabaseSync, id: string): void {
  try {
    db.prepare('UPDATE source_locks SET heartbeat_ms = ? WHERE source_id = ? AND token = ?').run(
      Date.now(),
      id,
      TOKEN,
    )
  } catch {}
}

function release(db: DatabaseSync, id: string): void {
  try {
    db.prepare('DELETE FROM source_locks WHERE source_id = ? AND token = ?').run(id, TOKEN)
  } catch {}
}

function isBusy(err: unknown): boolean {
  return err instanceof Error && /database is locked|SQLITE_BUSY/i.test(err.message)
}
