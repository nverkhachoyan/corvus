import { randomUUID } from 'node:crypto'
import { hostname } from 'node:os'

const HOST = hostname()

// Names this process in rows it owns (locks, turn drafts) that other processes share the database with.
export const PROCESS_TOKEN = `${HOST}/${process.pid}/${randomUUID()}`

export type RowOwner = { token: string; host: string; pid: number; heartbeatMs: number }

export function ownerProcess(): Omit<RowOwner, 'heartbeatMs'> {
  return { token: PROCESS_TOKEN, host: HOST, pid: process.pid }
}

// Another process's row is abandoned once its heartbeat is old or its pid is gone on this host.
export function ownerGone(owner: RowOwner, now: number, staleMs: number): boolean {
  if (owner.token === PROCESS_TOKEN) return false
  if (now - owner.heartbeatMs > staleMs) return true
  return owner.host === HOST && !isAlive(owner.pid)
}

function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch (err) {
    return err instanceof Error && 'code' in err && err.code === 'EPERM'
  }
}
