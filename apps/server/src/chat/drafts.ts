import { randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import type { ChatEvent } from '@corvus/shared/chat'
import { ownerGone, ownerProcess, PROCESS_TOKEN } from '../process-owner.ts'
import { storedEvents } from './events.ts'
import { addMessage, getThread, type Message, parseEvents } from './threads.ts'

const FLUSH_MS = 1_000
const HEARTBEAT_MS = 20_000
export const STALE_DRAFT_MS = 120_000
export const CUT_OFF_REASON = 'Corvus closed before this answer finished.'

export type DraftMeta = { model?: string; effort?: string; fastMode: boolean }

export type TurnDraft = {
  update(text: string, events: readonly ChatEvent[], model?: string): void
  // Saves the turn's message (if any) and drops the draft in one transaction.
  settle(save: () => Message | null): Message | null
  // Stops writing; a draft left behind is recovered once this process no longer runs it.
  close(): void
}

// Drafts this process is writing now; its own other drafts were left by a turn that threw.
const live = new Set<string>()

function hasAnswer(text: string, events: readonly ChatEvent[]): boolean {
  return text.length > 0 || events.some((event) => event.type === 'tool_call')
}

// Keeps what a running turn has streamed in turn_drafts. Draft writes are best effort: a turn
// whose chat was deleted, or a busy database, must not fail because of them.
export function startTurnDraft(db: DatabaseSync, threadId: string, meta: DraftMeta): TurnDraft {
  const id = randomUUID()
  const owner = ownerProcess()
  live.add(id)
  let latest: { text: string; events: readonly ChatEvent[]; model?: string } | null = null
  let written = false
  let lastFlush = 0
  let timer: ReturnType<typeof setTimeout> | undefined

  const flush = () => {
    timer = undefined
    const pending = latest
    if (!pending || !hasAnswer(pending.text, pending.events)) return
    latest = null
    lastFlush = Date.now()
    const events = storedEvents(pending.events)
    try {
      db.prepare(
        `INSERT INTO turn_drafts (id, thread_id, token, host, pid, heartbeat_ms, content, events_json,
           model, effort, fast_mode, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (id) DO UPDATE SET heartbeat_ms = excluded.heartbeat_ms,
           content = excluded.content, events_json = excluded.events_json, model = excluded.model,
           updated_at = excluded.updated_at`,
      ).run(
        id,
        threadId,
        owner.token,
        owner.host,
        owner.pid,
        lastFlush,
        pending.text,
        events.length > 0 ? JSON.stringify(events) : null,
        pending.model ?? meta.model ?? null,
        meta.effort ?? null,
        meta.fastMode ? 1 : 0,
        new Date(lastFlush).toISOString(),
      )
      written = true
    } catch {}
  }

  const heartbeat = setInterval(() => {
    if (!written) return
    try {
      db.prepare('UPDATE turn_drafts SET heartbeat_ms = ? WHERE id = ?').run(Date.now(), id)
    } catch {}
  }, HEARTBEAT_MS)
  heartbeat.unref()

  const stop = () => {
    clearInterval(heartbeat)
    clearTimeout(timer)
    timer = undefined
  }

  return {
    update(text, events, model) {
      latest = { text, events, model }
      if (timer !== undefined) return
      timer = setTimeout(flush, Math.max(0, lastFlush + FLUSH_MS - Date.now()))
      timer.unref()
    },

    settle(save) {
      stop()
      latest = null
      live.delete(id)
      db.exec('BEGIN')
      try {
        const message = save()
        db.prepare('DELETE FROM turn_drafts WHERE id = ?').run(id)
        db.exec('COMMIT')
        return message
      } catch (err) {
        if (db.isTransaction) db.exec('ROLLBACK')
        throw err
      }
    },

    close() {
      if (!live.has(id)) return
      stop()
      flush()
      live.delete(id)
    },
  }
}

type DraftRow = {
  id: string
  threadId: string
  token: string
  host: string
  pid: number
  heartbeatMs: number
  content: string
  eventsJson: string | null
  model: string | null
  effort: string | null
  fastMode: boolean
  updatedAt: string
}

function toDraftRow(r: Record<string, unknown>): DraftRow {
  if (
    typeof r.id !== 'string' ||
    typeof r.thread_id !== 'string' ||
    typeof r.token !== 'string' ||
    typeof r.host !== 'string' ||
    typeof r.pid !== 'number' ||
    typeof r.heartbeat_ms !== 'number' ||
    typeof r.content !== 'string' ||
    typeof r.fast_mode !== 'number' ||
    typeof r.updated_at !== 'string'
  ) {
    throw new Error('Malformed turn_drafts row')
  }
  return {
    id: r.id,
    threadId: r.thread_id,
    token: r.token,
    host: r.host,
    pid: r.pid,
    heartbeatMs: r.heartbeat_ms,
    content: r.content,
    eventsJson: typeof r.events_json === 'string' ? r.events_json : null,
    model: typeof r.model === 'string' ? r.model : null,
    effort: typeof r.effort === 'string' ? r.effort : null,
    fastMode: r.fast_mode !== 0,
    updatedAt: r.updated_at,
  }
}

function abandoned(draft: DraftRow, now: number): boolean {
  if (draft.token === PROCESS_TOKEN) return !live.has(draft.id)
  return ownerGone(draft, now, STALE_DRAFT_MS)
}

function recoveredEvents(draft: DraftRow): ChatEvent[] {
  let events: ChatEvent[] = []
  try {
    events = draft.eventsJson === null ? [] : parseEvents(draft.eventsJson)
  } catch {}
  if (events.some((event) => event.type === 'done')) return events
  return [...events, { type: 'done', status: 'interrupted', error: CUT_OFF_REASON }]
}

/**
 * Turns drafts of turns whose process is gone into stopped answers in their chats, oldest first.
 * Returns the messages it added.
 */
export function recoverTurnDrafts(
  db: DatabaseSync,
  opts: { threadId?: string; now?: number } = {},
): Message[] {
  const now = opts.now ?? Date.now()
  const rows =
    opts.threadId === undefined
      ? db.prepare('SELECT id FROM turn_drafts ORDER BY updated_at').all()
      : db
          .prepare('SELECT id FROM turn_drafts WHERE thread_id = ? ORDER BY updated_at')
          .all(opts.threadId)
  const recovered: Message[] = []
  for (const row of rows) {
    if (typeof row.id !== 'string') continue
    const message = recoverOne(db, row.id, now)
    if (message) recovered.push(message)
  }
  return recovered
}

// Another process may recover the same draft at once, so the row is read again under the write lock.
function recoverOne(db: DatabaseSync, id: string, now: number): Message | null {
  db.exec('BEGIN IMMEDIATE')
  try {
    const found = db.prepare('SELECT * FROM turn_drafts WHERE id = ?').get(id)
    const draft = found ? toDraftRow(found) : null
    if (!draft || !abandoned(draft, now)) {
      db.exec('COMMIT')
      return null
    }
    const events = recoveredEvents(draft)
    const message =
      getThread(db, draft.threadId) && hasAnswer(draft.content, events)
        ? addMessage(db, draft.threadId, {
            role: 'assistant',
            content: draft.content,
            events,
            model: draft.model,
            effort: draft.effort,
            fastMode: draft.fastMode,
            createdAt: draft.updatedAt,
          })
        : null
    db.prepare('DELETE FROM turn_drafts WHERE id = ?').run(id)
    db.exec('COMMIT')
    return message
  } catch (err) {
    if (db.isTransaction) db.exec('ROLLBACK')
    throw err
  }
}

const SWEEP_MS = 60_000

// Recovers drafts left by an earlier run now, and then those a crashed `corvus chat` beside this server leaves.
export function startDraftRecovery(
  db: DatabaseSync,
  opts: { log: (line: string) => void; intervalMs?: number },
): { close(): void } {
  const sweep = (startup: boolean) => {
    try {
      const recovered = recoverTurnDrafts(db)
      if (recovered.length > 0) {
        opts.log(
          `chat: kept ${recovered.length} answer(s) cut off ${startup ? 'when Corvus last stopped' : 'by a process that ended'}`,
        )
      }
    } catch (err) {
      opts.log(`chat: ${err instanceof Error ? err.message : String(err)}`)
    }
  }
  sweep(true)
  const timer = setInterval(() => sweep(false), opts.intervalMs ?? SWEEP_MS)
  timer.unref()
  return { close: () => clearInterval(timer) }
}
