import { randomBytes } from 'node:crypto'
import type { DatabaseSync, SQLInputValue } from 'node:sqlite'
import {
  EXERCISE_STATUSES,
  MISCONCEPTION_STATUSES,
  STUDY_LOG_KINDS,
  type StudyLogEntryDto,
  type StudyLogHistoryItem,
  type StudyLogKind,
  type StudyLogQuery,
  type StudyLogSnapshot,
  type StudyLogStatus,
  type UndoStudyLogResponse,
} from '@corvus/shared/study-log'
import { z } from 'zod'
import { checkCitations } from './generators/citations.ts'
import { getSource } from './registry.ts'
import type { Source } from './sources/index.ts'
import { parseRef } from './sources/index.ts'

export const MAX_TITLE_LENGTH = 120
export const MAX_BODY_LENGTH = 800
export const MAX_NOTE_LENGTH = 400
export const MAX_REFS = 8
export const MAX_HISTORY = 15
export const RECHECK_AFTER_DAYS = 7
const DAY_MS = 24 * 60 * 60 * 1000
const MIN_SIMILARITY = 0.5

const STATUSES_BY_KIND: Record<StudyLogKind, readonly StudyLogStatus[]> = {
  misconception: MISCONCEPTION_STATUSES,
  exercise: EXERCISE_STATUSES,
  insight: [],
  decision: [],
}
const DEFAULT_STATUS: Record<StudyLogKind, StudyLogStatus | null> = {
  misconception: 'open',
  exercise: 'todo',
  insight: null,
  decision: null,
}

export function normalizeChapter(raw: string | null | undefined): string | null {
  const text = raw?.trim().toLowerCase() ?? ''
  if (!text) return null
  const n = /^(?:chapter|ch)?[\s._-]*0*(\d+)$/.exec(text)?.[1]
  return n === undefined ? text : `ch${n.padStart(2, '0')}`
}

export function chapterFromRef(ref: string): string | null {
  let path: string
  try {
    path = parseRef(ref).path
  } catch {
    return null
  }
  for (const segment of path.split('/')) {
    const n = /^(?:chapter|ch)[\s._-]*0*(\d+)(?!\d)/i.exec(segment)?.[1]
    if (n !== undefined) return `ch${n.padStart(2, '0')}`
  }
  return null
}

export function normalizeExercise(raw: string | null | undefined): string | null {
  const text =
    raw
      ?.trim()
      .toLowerCase()
      .replace(/^ex(?:ercise)?\.?\s*(?=\d)/, '') ?? ''
  const parts = text.split(/[^a-z0-9]+/).filter(Boolean)
  if (parts.length === 0) return null
  return parts.map((p) => (/^\d+$/.test(p) ? String(Number(p)) : p)).join('.')
}

function chapterFromExercise(exercise: string | null): string | null {
  const n = exercise ? /^(\d+)\./.exec(exercise)?.[1] : undefined
  return n === undefined ? null : `ch${n.padStart(2, '0')}`
}

const STOPWORDS = new Set(
  'the and for with that this from into are was not but its what when how why does use using than then'.split(
    ' ',
  ),
)

export function titleTokens(text: string): Set<string> {
  const words = text.toLowerCase().match(/[\p{L}\p{N}_]+/gu) ?? []
  return new Set(words.filter((w) => w.length >= 3 && !STOPWORDS.has(w)))
}

export function similarTitles(a: string, b: string): boolean {
  const left = titleTokens(a)
  const right = titleTokens(b)
  const shared = [...left].filter((t) => right.has(t)).length
  const union = new Set([...left, ...right]).size
  return (
    shared >= Math.min(2, left.size, right.size) && shared > 0 && shared / union >= MIN_SIMILARITY
  )
}

const statusSchema = z.enum([...MISCONCEPTION_STATUSES, ...EXERCISE_STATUSES])
const snapshotSchema = z.object({
  title: z.string(),
  body: z.string(),
  status: statusSchema.nullable(),
  sourceId: z.string().nullable(),
  chapter: z.string().nullable(),
  exercise: z.string().nullable(),
  refs: z.array(z.string()),
  resolvedAt: z.string().nullable(),
})
const historySchema = z.array(
  z.object({
    at: z.string(),
    status: statusSchema.nullable(),
    note: z.string().optional(),
    threadId: z.string().nullable().optional(),
    prev: snapshotSchema.optional(),
  }),
)
const rowSchema = z.object({
  id: z.string(),
  kind: z.enum(STUDY_LOG_KINDS),
  title: z.string(),
  body: z.string(),
  status: statusSchema.nullable(),
  source_id: z.string().nullable(),
  chapter: z.string().nullable(),
  exercise: z.string().nullable(),
  refs_json: z.string(),
  history_json: z.string(),
  thread_id: z.string().nullable(),
  resolved_at: z.string().nullable(),
  created_at: z.string(),
  updated_at: z.string(),
})

function toEntry(raw: unknown): StudyLogEntryDto {
  const row = rowSchema.parse(raw)
  return {
    id: row.id,
    kind: row.kind,
    title: row.title,
    body: row.body,
    status: row.status,
    sourceId: row.source_id,
    chapter: row.chapter,
    exercise: row.exercise,
    refs: z.array(z.string()).parse(JSON.parse(row.refs_json)),
    history: historySchema.parse(JSON.parse(row.history_json)),
    threadId: row.thread_id,
    resolvedAt: row.resolved_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }
}

function snapshot(entry: StudyLogSnapshot): StudyLogSnapshot {
  return {
    title: entry.title,
    body: entry.body,
    status: entry.status,
    sourceId: entry.sourceId,
    chapter: entry.chapter,
    exercise: entry.exercise,
    refs: entry.refs,
    resolvedAt: entry.resolvedAt,
  }
}

export function getStudyLogEntry(db: DatabaseSync, id: string): StudyLogEntryDto | null {
  const row = db.prepare('SELECT * FROM study_log WHERE id = ?').get(id)
  return row ? toEntry(row) : null
}

export function studyLogNotebook(db: DatabaseSync, id: string): string | null {
  const row = db.prepare('SELECT notebook_id FROM study_log WHERE id = ?').get(id)
  return row && typeof row.notebook_id === 'string' ? row.notebook_id : null
}

export type StudyLogFilters = StudyLogQuery & { ids?: readonly string[]; limit?: number }

export function recheckCutoff(now: Date): string {
  return new Date(now.getTime() - RECHECK_AFTER_DAYS * DAY_MS).toISOString()
}

export function listStudyLog(
  db: DatabaseSync,
  notebookId: string,
  filters: StudyLogFilters = {},
  now: Date = new Date(),
): StudyLogEntryDto[] {
  const where = ['notebook_id = ?']
  const values: SQLInputValue[] = [notebookId]
  if (filters.ids) {
    where.push(`id IN (${filters.ids.map(() => '?').join(', ') || 'NULL'})`)
    values.push(...filters.ids)
  }
  if (filters.kind) {
    where.push('kind = ?')
    values.push(filters.kind)
  }
  if (filters.status) {
    where.push('status = ?')
    values.push(filters.status)
  }
  const chapter = normalizeChapter(filters.chapter)
  if (chapter) {
    where.push('chapter = ?')
    values.push(chapter)
  }
  if (filters.source) {
    const prefix = `${filters.source}:`
    where.push(
      `(source_id = ? OR EXISTS (SELECT 1 FROM json_each(study_log.refs_json)
         WHERE substr(value, 1, ?) = ?))`,
    )
    values.push(filters.source, prefix.length, prefix)
  }
  for (const token of (filters.q ?? '').toLowerCase().split(/\s+/).filter(Boolean)) {
    where.push(
      `instr(lower(title || ' ' || body || ' ' || coalesce(chapter, '') || ' ' ||
         coalesce(exercise, '') || ' ' || refs_json), ?) > 0`,
    )
    values.push(token)
  }
  if (filters.dueRecheck) {
    // A re-check is done once an item tagged with the entry is answered right after it was resolved.
    where.push(
      `status = 'resolved' AND resolved_at <= ? AND NOT EXISTS (
         SELECT 1 FROM artifacts a
         JOIN json_each(a.payload_json, CASE a.kind WHEN 'quiz' THEN '$.questions' ELSE '$.cards' END) item
         JOIN json_each(item.value, '$.studyLogIds') tagged ON tagged.value = study_log.id
         JOIN attempts t ON t.artifact_id = a.id AND t.artifact_revision = a.revision AND t.created_at > study_log.resolved_at
         WHERE a.notebook_id = study_log.notebook_id
           AND json_extract(t.answers_json, '$[' || item.key || ']') =
             CASE a.kind WHEN 'quiz' THEN json_extract(item.value, '$.answer') ELSE 1 END)`,
    )
    values.push(recheckCutoff(now))
  }
  const limit = filters.limit ? ` LIMIT ${Math.max(1, Math.floor(filters.limit))}` : ''
  return db
    .prepare(
      `SELECT * FROM study_log WHERE ${where.join(' AND ')}
       ORDER BY updated_at DESC, rowid DESC${limit}`,
    )
    .all(...values)
    .map(toEntry)
}

export type StudyLogCount = { kind: StudyLogKind; status: StudyLogStatus | null; count: number }

export function studyLogCounts(db: DatabaseSync, notebookId: string): StudyLogCount[] {
  const countRow = z.object({
    kind: z.enum(STUDY_LOG_KINDS),
    status: statusSchema.nullable(),
    n: z.number(),
  })
  return db
    .prepare(
      `SELECT kind, status, COUNT(*) AS n FROM study_log WHERE notebook_id = ?
       GROUP BY kind, status ORDER BY kind, status`,
    )
    .all(notebookId)
    .map((raw) => {
      const row = countRow.parse(raw)
      return { kind: row.kind, status: row.status, count: row.n }
    })
}

export type StudyLogInput = {
  id?: string
  kind?: StudyLogKind
  title?: string
  body?: string
  status?: StudyLogStatus | null
  sourceId?: string | null
  chapter?: string | null
  exercise?: string | null
  refs?: readonly string[]
  note?: string
  allowDuplicate?: boolean
}

export type StudyLogAction = 'created' | 'updated' | 'resolved' | 'reopened' | 'unchanged'
export type StudyLogChange = { action: StudyLogAction; entry: StudyLogEntryDto }

export type WriteOptions = {
  loadSource: (id: string) => Promise<Source>
  threadId: string | null
  /** The agent must ground misconceptions and insights in at least one ref. */
  requireRefs: boolean
  /** Refuse new entries that look like existing ones. */
  dedupe: boolean
  now?: () => Date
}

export type WriteResult = { ok: true; changes: StudyLogChange[] } | { ok: false; errors: string[] }

type Planned = {
  index: number
  existing: StudyLogEntryDto | null
  kind: StudyLogKind
  next: StudyLogSnapshot
  explicitSource: boolean
  explicitChapter: boolean
  note: string | undefined
  allowDuplicate: boolean
}

function exerciseKey(chapter: string | null, exercise: string | null): string {
  return `${chapter ?? ''}|${exercise ?? ''}`
}

function sameSnapshot(a: StudyLogSnapshot, b: StudyLogSnapshot): boolean {
  return JSON.stringify(snapshot(a)) === JSON.stringify(snapshot(b))
}

function plan(
  db: DatabaseSync,
  notebookId: string,
  input: StudyLogInput,
  index: number,
  errors: string[],
): Planned | null {
  const at = `entries[${index}]`
  const fail = (message: string) => {
    errors.push(`${at}: ${message}`)
    return null
  }
  const existing = input.id ? getStudyLogEntry(db, input.id) : null
  if (input.id && (!existing || studyLogNotebook(db, input.id) !== notebookId)) {
    return fail(`there is no study log entry "${input.id}" in this notebook.`)
  }
  if (existing && input.kind && input.kind !== existing.kind) {
    return fail(`kind can't change (entry ${existing.id} is a ${existing.kind}).`)
  }
  const kind = existing?.kind ?? input.kind
  if (!kind) return fail('kind is required for a new entry.')

  const base: StudyLogSnapshot = existing ?? {
    title: '',
    body: '',
    status: DEFAULT_STATUS[kind],
    sourceId: null,
    chapter: null,
    exercise: null,
    refs: [],
    resolvedAt: null,
  }
  const next: StudyLogSnapshot = {
    title: input.title === undefined ? base.title : input.title.replace(/\s+/g, ' ').trim(),
    body: input.body === undefined ? base.body : input.body.trim(),
    status: input.status === undefined ? base.status : input.status,
    sourceId: input.sourceId === undefined ? base.sourceId : input.sourceId || null,
    chapter: input.chapter === undefined ? base.chapter : normalizeChapter(input.chapter),
    exercise: input.exercise === undefined ? base.exercise : normalizeExercise(input.exercise),
    refs: input.refs === undefined ? base.refs : [...new Set(input.refs.map((r) => r.trim()))],
    resolvedAt: base.resolvedAt,
  }
  if (!existing && next.status === null) next.status = DEFAULT_STATUS[kind]

  const problems: string[] = []
  if (!next.title) problems.push('title is required.')
  if (next.title.length > MAX_TITLE_LENGTH) {
    problems.push(
      `title is ${next.title.length} characters; the limit is ${MAX_TITLE_LENGTH}. Shorten it.`,
    )
  }
  if (next.body.length > MAX_BODY_LENGTH) {
    problems.push(
      `body is ${next.body.length} characters; the limit is ${MAX_BODY_LENGTH}. Shorten it.`,
    )
  }
  if ((input.note?.length ?? 0) > MAX_NOTE_LENGTH) {
    problems.push(`note is longer than ${MAX_NOTE_LENGTH} characters. Shorten it.`)
  }
  const allowed = STATUSES_BY_KIND[kind]
  if (allowed.length === 0 && next.status !== null) {
    problems.push(`a ${kind} has no status; leave status out.`)
  } else if (allowed.length > 0 && (next.status === null || !allowed.includes(next.status))) {
    problems.push(`status for a ${kind} must be one of ${allowed.join(', ')}.`)
  }
  if (kind === 'exercise' && !next.exercise) {
    problems.push('an exercise needs its exercise key, e.g. "5.2".')
  }
  if (kind !== 'exercise' && next.exercise) {
    problems.push(`exercise is only for exercise entries, not a ${kind}.`)
  }
  if (next.refs.length > MAX_REFS) problems.push(`at most ${MAX_REFS} refs.`)
  if (next.sourceId && getSource(db, next.sourceId)?.notebookId !== notebookId) {
    problems.push(`there is no source "${next.sourceId}" in this notebook.`)
  }
  if (problems.length > 0) {
    for (const p of problems) errors.push(`${at}: ${p}`)
    return null
  }
  return {
    index,
    existing,
    kind,
    next,
    explicitSource: input.sourceId !== undefined,
    explicitChapter: input.chapter !== undefined,
    note: input.note?.trim() || undefined,
    allowDuplicate: input.allowDuplicate === true,
  }
}

function deriveFromRefs(p: Planned): void {
  const [first] = p.next.refs
  if (!p.next.sourceId && !p.explicitSource && first) {
    try {
      p.next.sourceId = parseRef(first).sourceId
    } catch {
      // Unparseable refs were already reported by checkCitations.
    }
  }
  if (!p.next.chapter && !p.explicitChapter) {
    p.next.chapter =
      p.next.refs.map(chapterFromRef).find((c) => c !== null) ??
      chapterFromExercise(p.next.exercise)
  }
}

function duplicateMessage(index: number, match: StudyLogSnapshot & { id: string; kind: string }) {
  return (
    `entries[${index}]: looks like existing entry ${match.id} (${match.kind}` +
    `${match.status ? `, ${match.status}` : ''}): "${match.title}". Update it with id ` +
    `"${match.id}" instead, or pass allow_duplicate: true if it is genuinely different.`
  )
}

function findDuplicates(db: DatabaseSync, notebookId: string, planned: Planned[]): string[] {
  const errors: string[] = []
  const all = listStudyLog(db, notebookId)
  const updatedIds = new Set(planned.flatMap((p) => (p.existing ? [p.existing.id] : [])))
  const pending: { index: number; kind: StudyLogKind; next: StudyLogSnapshot }[] = []
  for (const p of planned) {
    const others = all.filter((e) => e.kind === p.kind && e.id !== p.existing?.id)
    if (p.kind === 'exercise') {
      const key = exerciseKey(p.next.chapter, p.next.exercise)
      const changed = !p.existing || exerciseKey(p.existing.chapter, p.existing.exercise) !== key
      const clash = changed
        ? others.find((e) => !updatedIds.has(e.id) && exerciseKey(e.chapter, e.exercise) === key)
        : undefined
      const inBatch = pending.find(
        (q) => q.kind === 'exercise' && exerciseKey(q.next.chapter, q.next.exercise) === key,
      )
      if (clash && !p.allowDuplicate) errors.push(duplicateMessage(p.index, clash))
      else if (inBatch && changed) {
        errors.push(`entries[${p.index}]: duplicates entries[${inBatch.index}] (same exercise).`)
      }
    } else if (!p.existing && !p.allowDuplicate) {
      const clash = others.find((e) => similarTitles(e.title, p.next.title))
      const inBatch = pending.find(
        (q) => q.kind === p.kind && similarTitles(q.next.title, p.next.title),
      )
      if (clash) errors.push(duplicateMessage(p.index, clash))
      else if (inBatch) {
        errors.push(
          `entries[${p.index}]: looks like entries[${inBatch.index}] in this call; merge them.`,
        )
      }
    }
    pending.push({ index: p.index, kind: p.kind, next: p.next })
  }
  return errors
}

function newId(db: DatabaseSync): string {
  for (;;) {
    const id = randomBytes(4).toString('hex')
    if (!db.prepare('SELECT 1 FROM study_log WHERE id = ?').get(id)) return id
  }
}

function actionFor(p: Planned): StudyLogAction {
  if (!p.existing) return 'created'
  if (sameSnapshot(p.existing, p.next) && !p.note) return 'unchanged'
  if (p.next.status === 'resolved' && p.existing.status !== 'resolved') return 'resolved'
  if (p.existing.status === 'resolved' && p.next.status === 'open') return 'reopened'
  return 'updated'
}

function store(
  db: DatabaseSync,
  notebookId: string,
  p: Planned,
  threadId: string | null,
  at: string,
): string {
  const previous = p.existing?.status ?? null
  if (p.next.status === 'resolved' && previous !== 'resolved') p.next.resolvedAt = at
  if (p.next.status !== 'resolved') p.next.resolvedAt = null
  const item: StudyLogHistoryItem = {
    at,
    status: p.next.status,
    ...(p.note ? { note: p.note } : {}),
    threadId,
    ...(p.existing ? { prev: snapshot(p.existing) } : {}),
  }
  const history = [...(p.existing?.history ?? []), item].slice(-MAX_HISTORY)
  if (!p.existing) {
    const id = newId(db)
    db.prepare(
      `INSERT INTO study_log (id, notebook_id, kind, title, body, status, source_id, chapter,
         exercise, refs_json, history_json, thread_id, resolved_at, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      id,
      notebookId,
      p.kind,
      p.next.title,
      p.next.body,
      p.next.status,
      p.next.sourceId,
      p.next.chapter,
      p.next.exercise,
      JSON.stringify(p.next.refs),
      JSON.stringify(history),
      threadId,
      p.next.resolvedAt,
      at,
      at,
    )
    return id
  }
  db.prepare(
    `UPDATE study_log SET title = ?, body = ?, status = ?, source_id = ?, chapter = ?,
       exercise = ?, refs_json = ?, history_json = ?, thread_id = coalesce(?, thread_id),
       resolved_at = ?, updated_at = ?
     WHERE id = ?`,
  ).run(
    p.next.title,
    p.next.body,
    p.next.status,
    p.next.sourceId,
    p.next.chapter,
    p.next.exercise,
    JSON.stringify(p.next.refs),
    JSON.stringify(history),
    threadId,
    p.next.resolvedAt,
    at,
    p.existing.id,
  )
  return p.existing.id
}

/** Validates every entry first and writes all of them in one transaction, or none. */
export async function writeStudyLog(
  db: DatabaseSync,
  notebookId: string,
  inputs: readonly StudyLogInput[],
  opts: WriteOptions,
): Promise<WriteResult> {
  const errors: string[] = []
  const planned = inputs
    .map((input, i) => plan(db, notebookId, input, i, errors))
    .filter((p): p is Planned => p !== null)
  const seen = new Set<string>()
  for (const p of planned) {
    if (!p.existing) continue
    if (seen.has(p.existing.id)) errors.push(`entries[${p.index}]: ${p.existing.id} appears twice.`)
    seen.add(p.existing.id)
  }

  const check = await checkCitations(
    planned.flatMap((p) => p.next.refs),
    opts.loadSource,
  )
  if (check.errors.length > 0) {
    errors.push(
      ...check.errors.map((e) => `ref ${e} (read the file to get a valid ref, or drop it)`),
    )
  }
  for (const p of planned) {
    p.next.refs = p.next.refs.map((r) => check.normalized.get(r) ?? r)
    deriveFromRefs(p)
    if (
      opts.requireRefs &&
      p.next.refs.length === 0 &&
      (p.kind === 'misconception' || p.kind === 'insight')
    ) {
      errors.push(`entries[${p.index}]: a ${p.kind} needs at least one ref that grounds it.`)
    }
  }
  if (opts.dedupe) errors.push(...findDuplicates(db, notebookId, planned))
  if (errors.length > 0) return { ok: false, errors }

  const at = (opts.now?.() ?? new Date()).toISOString()
  const results: { action: StudyLogAction; id: string }[] = []
  db.exec('BEGIN')
  try {
    for (const p of planned) {
      const action = actionFor(p)
      const id =
        action === 'unchanged' && p.existing
          ? p.existing.id
          : store(db, notebookId, p, opts.threadId, at)
      results.push({ action, id })
    }
    db.exec('COMMIT')
  } catch (err) {
    db.exec('ROLLBACK')
    throw err
  }
  const changes = results.map(({ action, id }) => {
    const entry = getStudyLogEntry(db, id)
    if (!entry) throw new Error(`Study log entry ${id} was not stored`)
    return { action, entry }
  })
  return { ok: true, changes }
}

export function deleteStudyLogEntry(db: DatabaseSync, id: string): boolean {
  return db.prepare('DELETE FROM study_log WHERE id = ?').run(id).changes > 0
}

/** Reverts the latest change from its `prev`, or deletes an entry that has none. */
export function undoStudyLogEntry(
  db: DatabaseSync,
  id: string,
  now: () => Date = () => new Date(),
): UndoStudyLogResponse | null {
  const entry = getStudyLogEntry(db, id)
  if (!entry) return null
  const prev = entry.history.at(-1)?.prev
  if (!prev) {
    deleteStudyLogEntry(db, id)
    return { entry: null }
  }
  const sourceId = prev.sourceId && getSource(db, prev.sourceId) ? prev.sourceId : null
  db.prepare(
    `UPDATE study_log SET title = ?, body = ?, status = ?, source_id = ?, chapter = ?,
       exercise = ?, refs_json = ?, history_json = ?, resolved_at = ?, updated_at = ?
     WHERE id = ?`,
  ).run(
    prev.title,
    prev.body,
    prev.status,
    sourceId,
    prev.chapter,
    prev.exercise,
    JSON.stringify(prev.refs),
    JSON.stringify(entry.history.slice(0, -1)),
    prev.resolvedAt,
    now().toISOString(),
    id,
  )
  return { entry: getStudyLogEntry(db, id) }
}
