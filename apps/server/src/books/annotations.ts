/**
 * The learner's own marks on a book (M16): tags and a short note on one block, optionally on
 * words selected inside it, plus where they are in each chapter (reading progress). Both are
 * rows in corvus.db and never touch the book. A mark keeps its block's text hash, so one whose
 * passage changed shows as stale, the way asides do.
 */
import { randomBytes } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import type { AnnotationDto, ReadingProgressDto, TagCountDto } from '@corvus/shared/books'
import { z } from 'zod'
import { getSource, loadSource } from '../registry.ts'
import { type BookBlock, bookBlocks } from './meta.ts'

export const MAX_TAGS = 12
export const MAX_TAG_LENGTH = 40
export const MAX_NOTE_LENGTH = 4000
export const MAX_QUOTE_LENGTH = 1000

/** Tags as stored: trimmed, lower case, without a leading `#`, once each. */
export function normalizeTags(tags: readonly string[]): string[] {
  const out: string[] = []
  for (const raw of tags) {
    const tag = raw.trim().replace(/^#+/, '').toLowerCase().replace(/\s+/g, '-')
    if (tag && tag.length <= MAX_TAG_LENGTH && !out.includes(tag)) out.push(tag)
  }
  return out.slice(0, MAX_TAGS)
}

async function blocksOf(db: DatabaseSync, notebookId: string, sourceId: string) {
  const record = getSource(db, sourceId)
  if (record?.kind !== 'book' || record.notebookId !== notebookId) {
    throw new Error(`Unknown book: ${sourceId}`)
  }
  return bookBlocks(await loadSource(db, sourceId))
}

export type NewAnnotation = {
  sourceId: string
  block: string
  quote?: string | null
  tags?: readonly string[]
  note?: string
}

function cleanQuote(quote: string | null | undefined): string | null {
  const text = quote?.replace(/\s+/g, ' ').trim() ?? ''
  return text ? text.slice(0, MAX_QUOTE_LENGTH) : null
}

/** Marks one block of a book; throws when the book or block doesn't exist. */
export async function createAnnotation(
  db: DatabaseSync,
  notebookId: string,
  input: NewAnnotation,
  now: () => Date = () => new Date(),
): Promise<AnnotationDto> {
  const blocks = await blocksOf(db, notebookId, input.sourceId)
  const block = blocks.get(input.block)
  if (!block) throw new Error(`${input.sourceId} has no block ${input.block}`)
  const id = randomBytes(6).toString('hex')
  const at = now().toISOString()
  db.prepare(
    `INSERT INTO annotations (id, notebook_id, source_id, path, block_id, block_hash, quote,
       tags_json, note, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    id,
    notebookId,
    input.sourceId,
    block.file,
    block.id,
    block.hash,
    cleanQuote(input.quote),
    JSON.stringify(normalizeTags(input.tags ?? [])),
    (input.note ?? '').trim().slice(0, MAX_NOTE_LENGTH),
    at,
    at,
  )
  const [created] = await listAnnotations(db, notebookId, { id })
  if (!created) throw new Error('The annotation was not stored')
  return created
}

/** Changes the fields given; false when there is no such annotation. */
export function updateAnnotation(
  db: DatabaseSync,
  id: string,
  patch: { tags?: readonly string[]; note?: string; quote?: string | null },
  now: () => Date = () => new Date(),
): boolean {
  const sets: string[] = []
  const values: (string | null)[] = []
  if (patch.tags !== undefined) {
    sets.push('tags_json = ?')
    values.push(JSON.stringify(normalizeTags(patch.tags)))
  }
  if (patch.note !== undefined) {
    sets.push('note = ?')
    values.push(patch.note.trim().slice(0, MAX_NOTE_LENGTH))
  }
  if (patch.quote !== undefined) {
    sets.push('quote = ?')
    values.push(cleanQuote(patch.quote))
  }
  sets.push('updated_at = ?')
  values.push(now().toISOString())
  const result = db
    .prepare(`UPDATE annotations SET ${sets.join(', ')} WHERE id = ?`)
    .run(...values, id)
  return result.changes > 0
}

export function deleteAnnotation(db: DatabaseSync, id: string): boolean {
  return db.prepare('DELETE FROM annotations WHERE id = ?').run(id).changes > 0
}

/** The notebook an annotation belongs to, or null. */
export function annotationNotebook(db: DatabaseSync, id: string): string | null {
  const row = db.prepare('SELECT notebook_id FROM annotations WHERE id = ?').get(id)
  return row && typeof row.notebook_id === 'string' ? row.notebook_id : null
}

const rowSchema = z.object({
  id: z.string(),
  source_id: z.string(),
  path: z.string(),
  block_id: z.string(),
  block_hash: z.string(),
  quote: z.string().nullable(),
  tags_json: z.string(),
  note: z.string(),
  created_at: z.string(),
  updated_at: z.string(),
})

const tagsSchema = z.array(z.string())

export type AnnotationFilters = {
  id?: string
  sourceId?: string
  /** A chapter id (`ch06`): annotations on blocks in it. */
  chapter?: string
  path?: string
  tag?: string
}

/**
 * A notebook's annotations, filtered, each placed and checked against its book as it is now:
 * by file, then in the order their blocks come in it.
 */
export async function listAnnotations(
  db: DatabaseSync,
  notebookId: string,
  filters: AnnotationFilters = {},
): Promise<AnnotationDto[]> {
  const where = ['notebook_id = ?']
  const values: string[] = [notebookId]
  if (filters.id) {
    where.push('id = ?')
    values.push(filters.id)
  }
  if (filters.sourceId) {
    where.push('source_id = ?')
    values.push(filters.sourceId)
  }
  const rows = db
    .prepare(`SELECT * FROM annotations WHERE ${where.join(' AND ')} ORDER BY created_at, rowid`)
    .all(...values)
    .map((raw) => rowSchema.parse(raw))

  const blocksBySource = new Map<string, ReadonlyMap<string, BookBlock> | null>()
  const order = new Map<string, number>()
  const out: AnnotationDto[] = []
  for (const row of rows) {
    if (!blocksBySource.has(row.source_id)) {
      const blocks = await blocksOf(db, notebookId, row.source_id).catch(() => null)
      blocksBySource.set(row.source_id, blocks)
      for (const [i, id] of [...(blocks?.keys() ?? [])].entries()) {
        order.set(`${row.source_id}#${id}`, i)
      }
    }
    const block = blocksBySource.get(row.source_id)?.get(row.block_id)
    const path = block?.file ?? row.path
    const tags = tagsSchema.parse(JSON.parse(row.tags_json))
    if (filters.chapter && !path.startsWith(`${filters.chapter}/`)) continue
    if (filters.path && path !== filters.path) continue
    if (filters.tag && !tags.includes(filters.tag)) continue
    out.push({
      id: row.id,
      sourceId: row.source_id,
      path,
      block: row.block_id,
      quote: row.quote,
      tags,
      note: row.note,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      stale: !block || block.hash !== row.block_hash,
    })
  }
  const rank = (a: AnnotationDto) =>
    order.get(`${a.sourceId}#${a.block}`) ?? Number.MAX_SAFE_INTEGER
  return out.sort(
    (a, b) =>
      a.sourceId.localeCompare(b.sourceId) ||
      rank(a) - rank(b) ||
      a.createdAt.localeCompare(b.createdAt),
  )
}

/** Each tag in use in a notebook, most used first. */
export function listTags(db: DatabaseSync, notebookId: string): TagCountDto[] {
  const rows = db
    .prepare(
      `SELECT value AS tag, COUNT(*) AS n FROM annotations, json_each(annotations.tags_json)
       WHERE notebook_id = ? GROUP BY value ORDER BY n DESC, value`,
    )
    .all(notebookId)
  return rows.map((r) => ({ tag: String(r.tag), count: Number(r.n) }))
}

const progressRow = z.object({
  chapter: z.string(),
  section: z.string().nullable(),
  block_id: z.string().nullable(),
  scroll_json: z.string(),
  visited_json: z.string(),
  updated_at: z.string(),
})
const scrollSchema = z.record(z.string(), z.number())

function toProgress(raw: unknown): ReadingProgressDto {
  const row = progressRow.parse(raw)
  return {
    chapter: row.chapter,
    lastFile: row.section,
    block: row.block_id,
    opened: tagsSchema.parse(JSON.parse(row.visited_json)),
    scroll: scrollSchema.parse(JSON.parse(row.scroll_json)),
    updatedAt: row.updated_at,
  }
}

/** Where the learner is in each chapter of a book, most recently read first. */
export function bookProgress(db: DatabaseSync, bookId: string): ReadingProgressDto[] {
  return db
    .prepare(
      `SELECT chapter, section, block_id, scroll_json, visited_json, updated_at
       FROM reading_progress WHERE book_id = ? ORDER BY updated_at DESC, chapter`,
    )
    .all(bookId)
    .map(toProgress)
}

/**
 * Records a visit to a section (or a scroll in it): it becomes the chapter's last section, joins
 * the opened ones, and keeps its scroll offset and top block when given.
 */
export function saveProgress(
  db: DatabaseSync,
  notebookId: string,
  bookId: string,
  chapter: string,
  update: { file: string; scrollY?: number; block?: string | null },
  now: () => Date = () => new Date(),
): ReadingProgressDto {
  const current = bookProgress(db, bookId).find((p) => p.chapter === chapter)
  const opened = current?.opened ?? []
  const scroll = { ...(current?.scroll ?? {}) }
  if (update.scrollY !== undefined) scroll[update.file] = Math.max(0, Math.round(update.scrollY))
  const block = update.block === undefined ? (current?.block ?? null) : update.block
  db.prepare(
    `INSERT INTO reading_progress (notebook_id, book_id, chapter, section, block_id, scroll_json,
       visited_json, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT (book_id, chapter) DO UPDATE SET section = excluded.section,
       block_id = excluded.block_id, scroll_json = excluded.scroll_json,
       visited_json = excluded.visited_json, updated_at = excluded.updated_at`,
  ).run(
    notebookId,
    bookId,
    chapter,
    update.file,
    block,
    JSON.stringify(scroll),
    JSON.stringify(opened.includes(update.file) ? opened : [...opened, update.file]),
    now().toISOString(),
  )
  const saved = bookProgress(db, bookId).find((p) => p.chapter === chapter)
  if (!saved) throw new Error('Progress was not stored')
  return saved
}
