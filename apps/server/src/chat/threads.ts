import { randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import type { ChatEvent } from '@corvus/shared/chat'

export type Thread = {
  id: string
  notebookId: string
  title: string | null
  provider: string | null
  model: string | null
  effort: string | null
  fastMode: boolean
  providerSession: string | null
  lastSeen: Record<string, string>
  createdAt: string
}

export type Message = {
  id: number
  threadId: string
  role: 'user' | 'assistant'
  content: string
  events: ChatEvent[] | null
  model: string | null
  effort: string | null
  fastMode: boolean
  createdAt: string
}

function isRow(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

function parseLastSeen(json: string): Record<string, string> {
  const value: unknown = JSON.parse(json)
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new Error('last_seen_json must be a JSON object')
  }
  const result: Record<string, string> = {}
  for (const [k, v] of Object.entries(value)) {
    if (typeof v !== 'string') {
      throw new Error(`last_seen_json values must be strings, got ${typeof v} for key ${k}`)
    }
    result[k] = v
  }
  return result
}

function isChatEvent(value: unknown): value is ChatEvent {
  if (typeof value !== 'object' || value === null) return false
  if (!('type' in value) || typeof value.type !== 'string') return false
  switch (value.type) {
    case 'session':
      return 'sessionId' in value && typeof value.sessionId === 'string'
    case 'model':
      return 'model' in value && typeof value.model === 'string'
    case 'text':
      return 'text' in value && typeof value.text === 'string'
    case 'thinking':
      return (
        'text' in value &&
        typeof value.text === 'string' &&
        (!('at' in value) || value.at === undefined || typeof value.at === 'number') &&
        (!('durationMs' in value) ||
          value.durationMs === undefined ||
          typeof value.durationMs === 'number')
      )
    case 'tool_call':
      return (
        'id' in value &&
        typeof value.id === 'string' &&
        'name' in value &&
        typeof value.name === 'string' &&
        'input' in value
      )
    case 'tool_result':
      return (
        'id' in value &&
        typeof value.id === 'string' &&
        'output' in value &&
        typeof value.output === 'string' &&
        'isError' in value &&
        typeof value.isError === 'boolean'
      )
    case 'done':
      return (
        'status' in value &&
        (value.status === 'completed' ||
          value.status === 'interrupted' ||
          value.status === 'failed') &&
        (!('error' in value) || value.error === undefined || typeof value.error === 'string') &&
        (!('durationMs' in value) ||
          value.durationMs === undefined ||
          typeof value.durationMs === 'number')
      )
    default:
      return false
  }
}

export function parseEvents(json: string): ChatEvent[] {
  let value: unknown
  try {
    value = JSON.parse(json)
  } catch {
    throw new Error('events_json must be valid JSON')
  }
  if (!Array.isArray(value)) {
    throw new Error('events_json must be a JSON array')
  }
  const events: ChatEvent[] = []
  for (const item of value) {
    if (!isChatEvent(item)) {
      throw new Error(`Invalid ChatEvent in events_json: ${JSON.stringify(item)}`)
    }
    events.push(item)
  }
  return events
}

export function toThread(row: Record<string, unknown>): Thread {
  const {
    id,
    notebook_id,
    title,
    provider,
    model,
    effort,
    fast_mode,
    provider_session,
    last_seen_json,
    created_at,
  } = row
  if (
    typeof id !== 'string' ||
    typeof notebook_id !== 'string' ||
    typeof created_at !== 'string' ||
    typeof last_seen_json !== 'string'
  ) {
    throw new Error('Malformed thread row')
  }
  if (title !== null && title !== undefined && typeof title !== 'string') {
    throw new Error('Malformed thread row: title must be string or null')
  }
  if (provider !== null && provider !== undefined && typeof provider !== 'string') {
    throw new Error('Malformed thread row: provider must be string or null')
  }
  if (model !== null && model !== undefined && typeof model !== 'string') {
    throw new Error('Malformed thread row: model must be string or null')
  }
  if (effort !== null && effort !== undefined && typeof effort !== 'string') {
    throw new Error('Malformed thread row: effort must be string or null')
  }
  if (fast_mode !== undefined && typeof fast_mode !== 'number') {
    throw new Error('Malformed thread row: fast_mode must be number')
  }
  if (
    provider_session !== null &&
    provider_session !== undefined &&
    typeof provider_session !== 'string'
  ) {
    throw new Error('Malformed thread row: provider_session must be string or null')
  }
  return {
    id,
    notebookId: notebook_id,
    title: typeof title === 'string' ? title : null,
    provider: typeof provider === 'string' ? provider : null,
    model: typeof model === 'string' ? model : null,
    effort: typeof effort === 'string' ? effort : null,
    fastMode: fast_mode === 1,
    providerSession: typeof provider_session === 'string' ? provider_session : null,
    lastSeen: parseLastSeen(last_seen_json),
    createdAt: created_at,
  }
}

export function toMessage(row: Record<string, unknown>): Message {
  const { id, thread_id, role, content, events_json, created_at, model, effort, fast_mode } = row
  if (
    typeof id !== 'number' ||
    typeof thread_id !== 'string' ||
    typeof role !== 'string' ||
    typeof content !== 'string' ||
    typeof created_at !== 'string'
  ) {
    throw new Error('Malformed message row')
  }
  if (role !== 'user' && role !== 'assistant') {
    throw new Error(`Invalid message role: ${role}`)
  }
  if (events_json !== null && events_json !== undefined && typeof events_json !== 'string') {
    throw new Error('Malformed message row: events_json must be string or null')
  }
  if (model !== null && model !== undefined && typeof model !== 'string') {
    throw new Error('Malformed message row: model must be string or null')
  }
  if (effort !== null && effort !== undefined && typeof effort !== 'string') {
    throw new Error('Malformed message row: effort must be string or null')
  }
  if (fast_mode !== undefined && typeof fast_mode !== 'number') {
    throw new Error('Malformed message row: fast_mode must be number')
  }
  return {
    id,
    threadId: thread_id,
    role,
    content,
    events: typeof events_json === 'string' ? parseEvents(events_json) : null,
    model: typeof model === 'string' ? model : null,
    effort: typeof effort === 'string' ? effort : null,
    fastMode: fast_mode === 1,
    createdAt: created_at,
  }
}

export function createThread(
  db: DatabaseSync,
  input: {
    notebookId: string
    title?: string | null
    provider?: string | null
    model?: string | null
    effort?: string | null
    fastMode?: boolean
  },
): Thread {
  const id = randomUUID()
  const createdAt = new Date().toISOString()
  const { notebookId } = input
  const title = input.title ?? null
  const provider = input.provider ?? null
  const model = input.model ?? null
  const effort = input.effort ?? null
  const fastMode = input.fastMode ?? false
  db.prepare(
    'INSERT INTO threads (id, notebook_id, title, provider, model, effort, fast_mode, provider_session, last_seen_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
  ).run(id, notebookId, title, provider, model, effort, fastMode ? 1 : 0, null, '{}', createdAt)
  return {
    id,
    notebookId,
    title,
    provider,
    model,
    effort,
    fastMode,
    providerSession: null,
    lastSeen: {},
    createdAt,
  }
}

export function getThread(db: DatabaseSync, id: string): Thread | null {
  const row = db.prepare('SELECT * FROM threads WHERE id = ?').get(id)
  if (!isRow(row)) return null
  return toThread(row)
}

export function listThreads(db: DatabaseSync, notebookId: string, limit?: number): Thread[] {
  const sql = 'SELECT * FROM threads WHERE notebook_id = ? ORDER BY created_at DESC'
  const rows: unknown[] =
    limit !== undefined
      ? db.prepare(`${sql} LIMIT ?`).all(notebookId, limit)
      : db.prepare(sql).all(notebookId)
  const result: Thread[] = []
  for (const row of rows) {
    if (!isRow(row)) throw new Error('Malformed thread row')
    result.push(toThread(row))
  }
  return result
}

export function deleteThread(db: DatabaseSync, id: string): boolean {
  return db.prepare('DELETE FROM threads WHERE id = ?').run(id).changes > 0
}

export function addMessage(
  db: DatabaseSync,
  threadId: string,
  input: {
    role: 'user' | 'assistant'
    content: string
    events?: ChatEvent[] | null
    model?: string | null
    effort?: string | null
    fastMode?: boolean
    createdAt?: string
  },
): Message {
  if (input.role !== 'user' && input.role !== 'assistant') {
    throw new Error(`Invalid message role: ${input.role}`)
  }
  const createdAt = input.createdAt ?? new Date().toISOString()
  const eventsJson =
    input.events !== undefined && input.events !== null ? JSON.stringify(input.events) : null
  const model = input.model ?? null
  const effort = input.effort ?? null
  const fastMode = input.fastMode ?? false
  const result = db
    .prepare(
      'INSERT INTO messages (thread_id, role, content, events_json, created_at, model, effort, fast_mode) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    )
    .run(
      threadId,
      input.role,
      input.content,
      eventsJson,
      createdAt,
      model,
      effort,
      fastMode ? 1 : 0,
    )
  return {
    id: Number(result.lastInsertRowid),
    threadId,
    role: input.role,
    content: input.content,
    events: input.events ?? null,
    model,
    effort,
    fastMode,
    createdAt,
  }
}

export function getMessages(db: DatabaseSync, threadId: string): Message[] {
  const rows = db
    .prepare('SELECT * FROM messages WHERE thread_id = ? ORDER BY id ASC')
    .all(threadId)
  const result: Message[] = []
  for (const row of rows) {
    if (!isRow(row)) throw new Error('Malformed message row')
    result.push(toMessage(row))
  }
  return result
}

export function updateThread(
  db: DatabaseSync,
  id: string,
  updates: {
    providerSession?: string | null
    lastSeen?: Record<string, string>
    title?: string | null
    provider?: string | null
    model?: string | null
    effort?: string | null
    fastMode?: boolean
  },
): Thread | null {
  const setClauses: string[] = []
  const params: (string | number | null)[] = []

  if (updates.providerSession !== undefined) {
    setClauses.push('provider_session = ?')
    params.push(updates.providerSession)
  }
  if (updates.lastSeen !== undefined) {
    setClauses.push('last_seen_json = ?')
    params.push(JSON.stringify(updates.lastSeen))
  }
  if (updates.title !== undefined) {
    setClauses.push('title = ?')
    params.push(updates.title)
  }
  if (updates.provider !== undefined) {
    setClauses.push('provider = ?')
    params.push(updates.provider)
  }
  if (updates.model !== undefined) {
    setClauses.push('model = ?')
    params.push(updates.model)
  }
  if (updates.effort !== undefined) {
    setClauses.push('effort = ?')
    params.push(updates.effort)
  }
  if (updates.fastMode !== undefined) {
    setClauses.push('fast_mode = ?')
    params.push(updates.fastMode ? 1 : 0)
  }

  if (setClauses.length > 0) {
    params.push(id)
    db.prepare(`UPDATE threads SET ${setClauses.join(', ')} WHERE id = ?`).run(...params)
  }

  return getThread(db, id)
}
