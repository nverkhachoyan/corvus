import { randomBytes } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import type { LineRange, Source } from './sources/index.ts'

/**
 * The agent's edits to files in git and folder sources (#36). The bytes go through the
 * source's `writeFile` (in `sources/`); this module checks the change, records it with the
 * file's text before and after, and undoes it while the file still reads as the edit left it.
 */

export type EditChange =
  /** Replace `old` with `new`: exactly one match, or every match with `all`. */
  | { kind: 'replace'; old: string; new: string; all?: boolean }
  /** Write the whole file: creates it, or replaces it only with `overwrite`. */
  | { kind: 'write'; text: string; overwrite?: boolean }

export type SourceEdit = {
  id: string
  sourceId: string
  path: string
  threadId: string | null
  /** Null when the edit created the file. */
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
  /** How many places a replace changed. */
  replacements: number
  /** The changed lines in the new file, or null when lines were only removed. */
  range: LineRange | null
}

/** A refused edit or undo; `status` is the HTTP status it maps to. */
export class SourceEditError extends Error {
  readonly status: 400 | 404 | 409
  constructor(message: string, status: 400 | 404 | 409 = 400) {
    super(message)
    this.status = status
  }
}

function errorCode(err: unknown): unknown {
  return typeof err === 'object' && err !== null && 'code' in err ? err.code : undefined
}

/** The file's text, or null when it doesn't exist (or the source leaves it out). */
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

/**
 * Lines added and removed, and the changed lines' range in `after`, from the common prefix and
 * suffix (several replacements far apart count everything between them).
 */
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

/** Applies `change` to `source:path` and records it. Throws SourceEditError when refused. */
export async function applySourceEdit(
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
    after = change.text
    action = before === null ? 'created' : 'rewrote'
  }

  await source.writeFile(path, after)
  const afterVersion = await source.version(path)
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

/**
 * Puts the file back as it was before the edit (deleting a file the edit created). Refused
 * when the file has changed since, e.g. by a later edit: undo that one first.
 */
export async function undoSourceEdit(
  db: DatabaseSync,
  id: string,
  loadSource: (id: string) => Promise<Source>,
): Promise<SourceEdit> {
  const edit = getSourceEdit(db, id)
  if (!edit) throw new SourceEditError(`Unknown edit: ${id}`, 404)
  if (edit.undoneAt) throw new SourceEditError('This edit is already undone.', 409)
  const source = await loadSource(edit.sourceId)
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
  if (current !== edit.afterVersion) {
    throw new SourceEditError(
      current === null
        ? `${edit.path} has been deleted since this edit.`
        : `${edit.path} has changed since this edit. Undo later edits first, or fix it by hand.`,
      409,
    )
  }
  if (edit.before === null) await source.deleteFile(edit.path)
  else await source.writeFile(edit.path, edit.before)
  const undoneAt = new Date().toISOString()
  db.prepare('UPDATE source_edits SET undone_at = ? WHERE id = ?').run(undoneAt, id)
  return { ...edit, undoneAt }
}

const COLUMNS =
  'id, source_id, path, thread_id, before_text, after_text, after_version, added, removed, created_at, undone_at'

export function getSourceEdit(db: DatabaseSync, id: string): SourceEdit | null {
  const row = db.prepare(`SELECT ${COLUMNS} FROM source_edits WHERE id = ?`).get(id)
  return row ? toEdit(row) : null
}

/** A thread's edits, oldest first. */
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
