import { randomBytes } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import { SourceChangedError } from './sources/edits.ts'
import type { LineRange, Source } from './sources/types.ts'

export type EditChange =
  | { kind: 'replace'; old: string; new: string; all?: boolean }
  // lastRead: version of the file the agent last read or wrote (null: never); undefined skips the check.
  | { kind: 'write'; text: string; overwrite?: boolean; lastRead?: string | null }

export type SourceEdit = {
  id: string
  sourceId: string
  path: string
  threadId: string | null
  before: string | null
  after: string
  afterVersion: string
  added: number
  removed: number
  createdAt: string
  undoneAt: string | null
}

export type AppliedEdit = {
  edit: SourceEdit
  action: 'edited' | 'created' | 'rewrote'
  replacements: number
  range: LineRange | null
}

export class SourceEditError extends Error {
  readonly status: 400 | 404 | 409
  constructor(message: string, status: 400 | 404 | 409 = 400) {
    super(message)
    this.status = status
  }
}

const fileQueues = new Map<string, Promise<void>>()

// One edit or undo of a file at a time, so parallel tool calls can't both start from the same text.
async function oneAtATime<T>(source: Source, path: string, run: () => Promise<T>): Promise<T> {
  const key = `${source.root}\0${path}`
  const result = (fileQueues.get(key) ?? Promise.resolve()).then(run)
  const settled = result.then(
    () => {},
    () => {},
  )
  fileQueues.set(key, settled)
  try {
    return await result
  } finally {
    if (fileQueues.get(key) === settled) fileQueues.delete(key)
  }
}

function errorCode(err: unknown): unknown {
  return typeof err === 'object' && err !== null && 'code' in err ? err.code : undefined
}

async function readIfExists(source: Source, path: string): Promise<string | null> {
  try {
    return await source.read(path)
  } catch (err) {
    if (errorCode(err) === 'ENOENT') return null
    throw err
  }
}

function countMatches(text: string, needle: string): number {
  let count = 0
  for (let at = text.indexOf(needle); at !== -1; at = text.indexOf(needle, at + needle.length)) {
    count += 1
  }
  return count
}

function splitLines(text: string): string[] {
  if (text.length === 0) return []
  return (text.endsWith('\n') ? text.slice(0, -1) : text).split('\n')
}

export function diffStats(
  before: string | null,
  after: string,
): { added: number; removed: number; range: LineRange | null } {
  const a = splitLines(before ?? '')
  const b = splitLines(after)
  let prefix = 0
  while (prefix < a.length && prefix < b.length && a[prefix] === b[prefix]) prefix += 1
  let suffix = 0
  while (
    suffix < a.length - prefix &&
    suffix < b.length - prefix &&
    a[a.length - 1 - suffix] === b[b.length - 1 - suffix]
  ) {
    suffix += 1
  }
  const removed = a.length - prefix - suffix
  const added = b.length - prefix - suffix
  return {
    added,
    removed,
    range: added > 0 ? { start: prefix + 1, end: prefix + added } : null,
  }
}

function applyReplace(
  text: string,
  change: Extract<EditChange, { kind: 'replace' }>,
): { text: string; count: number } {
  if (change.old.length === 0) {
    throw new SourceEditError('old must not be empty; use write_file to write a whole file.')
  }
  if (change.old === change.new) throw new SourceEditError('old and new are the same text.')
  let oldText = change.old
  let newText = change.new
  let count = countMatches(text, oldText)
  // A file with CRLF line endings, matched with LF text: keep the file's endings.
  if (count === 0 && text.includes('\r\n') && !oldText.includes('\r')) {
    oldText = oldText.replace(/\n/g, '\r\n')
    newText = newText.replace(/\r?\n/g, '\r\n')
    count = countMatches(text, oldText)
  }
  if (count === 0) {
    throw new SourceEditError(
      'old was not found in the file. It must match the file exactly, whitespace included ' +
        '(without the line numbers read prints); read the lines again and retry.',
    )
  }
  if (count > 1 && !change.all) {
    throw new SourceEditError(
      `old matches ${count} places. Include more surrounding lines so it matches once, or set ` +
        'replace_all to change every match.',
    )
  }
  return { text: text.split(oldText).join(newText), count }
}

// Runs after `before` is read, so a save landing between the two reads is caught too.
async function refuseUnreadOverwrite(
  source: Source,
  path: string,
  lastRead: string | null,
): Promise<void> {
  const ref = `${source.id}:${path}`
  if (lastRead === null) {
    throw new SourceEditError(
      `Read ${ref} before overwriting it, so no text you haven't seen is replaced, or change ` +
        'part of it with edit_file.',
      409,
    )
  }
  if ((await source.version(path)) !== lastRead) {
    throw new SourceEditError(
      `${ref} has changed since you last read it in this chat (the learner may have saved it or ` +
        'undone an edit, or a git command changed it), so nothing was written. Read it again, ' +
        'then write it.',
      409,
    )
  }
}

export async function applySourceEdit(
  db: DatabaseSync,
  input: { source: Source; path: string; change: EditChange; threadId: string | null },
): Promise<AppliedEdit> {
  return oneAtATime(input.source, input.path, () => applyNow(db, input))
}

async function applyNow(
  db: DatabaseSync,
  input: { source: Source; path: string; change: EditChange; threadId: string | null },
): Promise<AppliedEdit> {
  const { source, path, change } = input
  if (!source.writeFile) {
    throw new SourceEditError(
      source.kind === 'git' || source.kind === 'folder'
        ? `Editing is turned off for ${source.id}; the learner can turn it on in its source details.`
        : `${source.id} is a ${source.kind} source, which Corvus keeps and never lets the agent edit.`,
    )
  }

  const before = await readIfExists(source, path)
  let after: string
  let replacements = 0
  let action: AppliedEdit['action']
  if (change.kind === 'replace') {
    if (before === null) {
      throw new SourceEditError(
        `${source.id}:${path} doesn't exist; use write_file to create it.`,
        404,
      )
    }
    const result = applyReplace(before, change)
    after = result.text
    replacements = result.count
    action = 'edited'
  } else {
    if (before !== null && !change.overwrite) {
      throw new SourceEditError(
        `${source.id}:${path} already exists. Use edit_file to change part of it, or set ` +
          'overwrite to replace the whole file.',
        409,
      )
    }
    if (before === change.text) throw new SourceEditError('The file already has that content.')
    if (before !== null && change.lastRead !== undefined) {
      await refuseUnreadOverwrite(source, path, change.lastRead)
    }
    after = change.text
    action = before === null ? 'created' : 'rewrote'
  }

  let afterVersion: string
  try {
    afterVersion = await source.writeFile(path, after, before)
  } catch (err) {
    if (!(err instanceof SourceChangedError)) throw err
    throw new SourceEditError(
      `${source.id}:${path} changed while this edit was being made (it may have just been saved ` +
        'elsewhere), so nothing was written. Read it again and redo the change.',
      409,
    )
  }
  const stats = diffStats(before, after)
  const edit: SourceEdit = {
    id: `e${randomBytes(6).toString('hex')}`,
    sourceId: source.id,
    path,
    threadId: input.threadId,
    before,
    after,
    afterVersion,
    added: stats.added,
    removed: stats.removed,
    createdAt: new Date().toISOString(),
    undoneAt: null,
  }
  db.prepare(
    `INSERT INTO source_edits
       (id, source_id, path, thread_id, before_text, after_text, after_version, added, removed, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    edit.id,
    edit.sourceId,
    edit.path,
    edit.threadId,
    edit.before,
    edit.after,
    edit.afterVersion,
    edit.added,
    edit.removed,
    edit.createdAt,
  )
  return { edit, action, replacements, range: stats.range }
}

// Refuses undo if the file version changed since this edit.
export async function undoSourceEdit(
  db: DatabaseSync,
  id: string,
  loadSource: (id: string) => Promise<Source>,
): Promise<SourceEdit> {
  const edit = getSourceEdit(db, id)
  if (!edit) throw new SourceEditError(`Unknown edit: ${id}`, 404)
  if (edit.undoneAt) throw new SourceEditError('This edit is already undone.', 409)
  const source = await loadSource(edit.sourceId)
  return oneAtATime(source, edit.path, () => undoNow(db, edit, source))
}

async function undoNow(db: DatabaseSync, edit: SourceEdit, source: Source): Promise<SourceEdit> {
  if (getSourceEdit(db, edit.id)?.undoneAt) {
    throw new SourceEditError('This edit is already undone.', 409)
  }
  if (!source.writeFile || !source.deleteFile) {
    throw new SourceEditError(
      `Editing is turned off for ${source.id}; turn it on to undo this edit.`,
      409,
    )
  }
  let current: string | null
  try {
    current = await source.version(edit.path)
  } catch (err) {
    if (errorCode(err) !== 'ENOENT') throw err
    current = null
  }
  const changed = new SourceEditError(
    `${edit.path} has changed since this edit. Undo later edits first, or fix it by hand.`,
    409,
  )
  if (current !== edit.afterVersion) {
    throw current === null
      ? new SourceEditError(`${edit.path} has been deleted since this edit.`, 409)
      : changed
  }
  try {
    if (edit.before === null) await source.deleteFile(edit.path, edit.after)
    else await source.writeFile(edit.path, edit.before, edit.after)
  } catch (err) {
    throw err instanceof SourceChangedError ? changed : err
  }
  const undoneAt = new Date().toISOString()
  db.prepare('UPDATE source_edits SET undone_at = ? WHERE id = ?').run(undoneAt, edit.id)
  return { ...edit, undoneAt }
}

const COLUMNS =
  'id, source_id, path, thread_id, before_text, after_text, after_version, added, removed, created_at, undone_at'

export function getSourceEdit(db: DatabaseSync, id: string): SourceEdit | null {
  const row = db.prepare(`SELECT ${COLUMNS} FROM source_edits WHERE id = ?`).get(id)
  return row ? toEdit(row) : null
}

export function listThreadEdits(db: DatabaseSync, threadId: string): SourceEdit[] {
  return db
    .prepare(`SELECT ${COLUMNS} FROM source_edits WHERE thread_id = ? ORDER BY created_at, rowid`)
    .all(threadId)
    .map(toEdit)
}

function text(row: Record<string, unknown>, key: string): string {
  const value = row[key]
  if (typeof value !== 'string') throw new Error(`Malformed source_edits row: ${key}`)
  return value
}

function nullableText(row: Record<string, unknown>, key: string): string | null {
  const value = row[key]
  if (value === null) return null
  if (typeof value !== 'string') throw new Error(`Malformed source_edits row: ${key}`)
  return value
}

function int(row: Record<string, unknown>, key: string): number {
  const value = row[key]
  if (typeof value !== 'number') throw new Error(`Malformed source_edits row: ${key}`)
  return value
}

function toEdit(row: Record<string, unknown>): SourceEdit {
  return {
    id: text(row, 'id'),
    sourceId: text(row, 'source_id'),
    path: text(row, 'path'),
    threadId: nullableText(row, 'thread_id'),
    before: nullableText(row, 'before_text'),
    after: text(row, 'after_text'),
    afterVersion: text(row, 'after_version'),
    added: int(row, 'added'),
    removed: int(row, 'removed'),
    createdAt: text(row, 'created_at'),
    undoneAt: nullableText(row, 'undone_at'),
  }
}
