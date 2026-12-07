/**
 * Asides: Corvus's additions to a book, rows in corvus.db hung from one of its blocks
 * and never written into it. An aside is added only at the learner's request (a CLI batch, a pin
 * from chat or the pin_aside tool), so adding one is the confirmation. Every entry of a batch is
 * checked before any is written: its block exists, every ref it cites resolves, and a built
 * explorer it mounts belongs to the book's notebook. Each cited book block is stored with its
 * text hash, so an aside whose passage changed shows as stale.
 */
import { randomBytes } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import type { AsideDto, CreateAsideResponse } from '@corvus/shared/books'
import { parse as parseYaml } from 'yaml'
import { z } from 'zod'
import { checkCitations } from '../generators/citations.ts'
import { getSource, listSources, loadSource } from '../registry.ts'
import { blockRange, parseRef, type Source } from '../sources/index.ts'
import { type BookBlock, bookBlocks } from './meta.ts'
import { fileBlocks } from './split.ts'

const outsideSchema = z.object({
  title: z.string().min(1),
  url: z.url(),
  by: z.string().nullish(),
})

export const asideEntrySchema = z.object({
  block: z.string().regex(/^b[0-9a-f]{6,}$/, 'a block id looks like b5d20aa'),
  scope: z.enum(['paragraph', 'section', 'chapter']).default('paragraph'),
  kind: z.enum(['explain', 'update']).default('explain'),
  title: z.string().min(1),
  body: z.string().min(1),
  outside: z.array(outsideSchema).default([]),
  by: z.string().min(1).default('corvus'),
})

export type AsideEntry = z.infer<typeof asideEntrySchema>

/** An aside to add: an entry, plus the built explorer it mounts and the chat it came from. */
export type NewAside = AsideEntry & {
  explorerId?: string | null
  sourceThreadId?: string | null
}

/** Parses an aside file: a YAML list of entries. Throws with every problem in it. */
export function parseAsideFile(text: string): AsideEntry[] {
  let value: unknown
  try {
    value = parseYaml(text)
  } catch (err) {
    throw new Error(err instanceof Error ? err.message : String(err))
  }
  const result = z.array(asideEntrySchema).min(1).safeParse(value)
  if (!result.success) {
    throw new Error(
      result.error.issues
        .map((i) => `${i.path.length > 0 ? `${i.path.join('.')}: ` : ''}${i.message}`)
        .join('\n'),
    )
  }
  return result.data
}

/** Markdown link targets and bare refs in a body: `[p. 248](book:ch06/01-x.md#b5d20aa)`. */
const LINK_TARGET = /\]\(([^)\s]+)\)/g

/** The refs a body cites: link targets that start with a registered source id. */
export function bodyRefs(body: string, sourceIds: ReadonlySet<string>): string[] {
  const refs = new Set<string>()
  for (const match of body.matchAll(LINK_TARGET)) {
    const target = match[1] ?? ''
    const colon = target.indexOf(':')
    if (colon > 0 && sourceIds.has(target.slice(0, colon))) refs.add(target)
  }
  return [...refs]
}

type StoredCite = { ref: string; hash: string }

function notebookOf(db: DatabaseSync, table: 'explorers' | 'threads', id: string): string | null {
  const row = db.prepare(`SELECT notebook_id FROM ${table} WHERE id = ?`).get(id)
  return row && typeof row.notebook_id === 'string' ? row.notebook_id : null
}

/** Problems with one entry against the book as it is now; the cites to store when there are none. */
async function checkEntry(
  db: DatabaseSync,
  bookId: string,
  notebookId: string,
  entry: NewAside,
  blocks: ReadonlyMap<string, BookBlock>,
): Promise<{ errors: string[]; cites: StoredCite[] }> {
  const errors: string[] = []
  const own = blocks.get(entry.block)
  if (!own) return { errors: [`${bookId} has no block ${entry.block}`], cites: [] }
  if (entry.scope === 'section' && own.heads !== 'section') {
    errors.push(`a section aside hangs from a section's heading; ${entry.block} isn't one`)
  }
  if (entry.scope === 'chapter' && own.heads !== 'chapter') {
    errors.push(`a chapter aside hangs from a chapter's title; ${entry.block} isn't one`)
  }
  if (entry.explorerId && notebookOf(db, 'explorers', entry.explorerId) !== notebookId) {
    errors.push(`no explorer ${entry.explorerId} in this notebook`)
  }
  if (entry.sourceThreadId && notebookOf(db, 'threads', entry.sourceThreadId) !== notebookId) {
    errors.push(`no chat ${entry.sourceThreadId} in this notebook`)
  }

  const sourceIds = new Set(listSources(db, notebookId).map((s) => s.id))
  const refs = bodyRefs(entry.body, sourceIds)
  const check = await checkCitations(refs, (id) =>
    sourceIds.has(id) ? loadSource(db, id) : Promise.reject(new Error(`Unknown source: ${id}`)),
  )
  errors.push(...check.errors)

  const cites: StoredCite[] = [{ ref: `${bookId}:${own.file}#${own.id}`, hash: own.hash }]
  for (const ref of refs) {
    const parsed = parseRef(ref)
    if (parsed.sourceId !== bookId || !parsed.block) continue
    const block = blocks.get(parsed.block)
    if (!block) continue // reported by checkCitations
    if (block.file !== parsed.path) {
      errors.push(`${ref}: block ${parsed.block} is in ${block.file}`)
      continue
    }
    if (!cites.some((c) => c.ref === ref)) cites.push({ ref, hash: block.hash })
  }
  return { errors, cites }
}

async function openBook(db: DatabaseSync, bookId: string) {
  const record = getSource(db, bookId)
  if (record?.kind !== 'book') throw new Error(`Unknown book: ${bookId}`)
  const source = await loadSource(db, bookId)
  return { notebookId: record.notebookId, source, blocks: await bookBlocks(source) }
}

function insertAsides(
  db: DatabaseSync,
  bookId: string,
  notebookId: string,
  checked: readonly { entry: NewAside; cites: StoredCite[] }[],
  now: () => Date,
): string[] {
  const insert = db.prepare(
    `INSERT INTO asides (id, notebook_id, book_id, block_id, scope, kind, title, body, cites_json,
       outside_json, explorer_id, source_thread_id, created_at, created_by)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  )
  const ids: string[] = []
  db.exec('BEGIN')
  try {
    for (const { entry, cites } of checked) {
      const id = randomBytes(4).toString('hex')
      insert.run(
        id,
        notebookId,
        bookId,
        entry.block,
        entry.scope,
        entry.kind,
        entry.title,
        entry.body.trim(),
        JSON.stringify(cites),
        JSON.stringify(entry.outside.map((o) => ({ ...o, by: o.by ?? null }))),
        entry.explorerId ?? null,
        entry.sourceThreadId ?? null,
        now().toISOString(),
        entry.by,
      )
      ids.push(id)
    }
    db.exec('COMMIT')
  } catch (err) {
    db.exec('ROLLBACK')
    throw err
  }
  return ids
}

/** Adds a batch of asides to a book; nothing is written unless every entry passes. */
export async function addAsides(
  db: DatabaseSync,
  bookId: string,
  entries: readonly NewAside[],
  now: () => Date = () => new Date(),
): Promise<string[]> {
  const book = await openBook(db, bookId)
  const checked: { entry: NewAside; cites: StoredCite[] }[] = []
  const errors: string[] = []
  for (const [i, entry] of entries.entries()) {
    const result = await checkEntry(db, bookId, book.notebookId, entry, book.blocks)
    errors.push(...result.errors.map((e) => `aside ${i + 1} (${entry.title}): ${e}`))
    checked.push({ entry, cites: result.cites })
  }
  if (errors.length > 0) throw new Error(errors.join('\n'))
  return insertAsides(db, bookId, book.notebookId, checked, now)
}

/**
 * The block a pin lands on: a block id as it is, or for a ref into the book the block holding
 * its first line (a whole file: its first block). Throws when there is none.
 */
async function pinBlock(
  bookId: string,
  source: Source,
  blocks: ReadonlyMap<string, BookBlock>,
  at: string,
): Promise<string> {
  if (!at.includes(':')) {
    if (!blocks.has(at)) throw new Error(`${bookId} has no block ${at}`)
    return at
  }
  const ref = parseRef(at)
  if (ref.sourceId !== bookId) throw new Error(`${at} is not in ${bookId}`)
  if (ref.block) {
    if (blocks.get(ref.block)?.file !== ref.path)
      throw new Error(`${ref.path} has no block ${ref.block}`)
    return ref.block
  }
  let text: string
  try {
    text = await source.read(ref.path)
  } catch {
    throw new Error(`${bookId} has no file ${ref.path}`)
  }
  const line = ref.range?.start ?? 1
  let found: string | null = null
  for (const { id } of fileBlocks(text)) {
    const range = blockRange(text, id)
    if (!range) continue
    if (found === null || range.start <= line) found = id
    if (range.end >= line) break
  }
  if (!found) throw new Error(`${ref.path} has no blocks`)
  return found
}

export type CreateAside = {
  /** A block id or a ref into the book; see pinBlock. */
  at: string
  title: string
  body: string
  kind?: 'explain' | 'update'
  explorerId?: string | null
  sourceThreadId?: string | null
  by: string
}

/** Pins one paragraph aside, from the web or the pin_aside tool. Throws with every problem. */
export async function createAside(
  db: DatabaseSync,
  bookId: string,
  input: CreateAside,
  now: () => Date = () => new Date(),
): Promise<CreateAsideResponse> {
  const book = await openBook(db, bookId)
  const block = await pinBlock(bookId, book.source, book.blocks, input.at.trim())
  const entry: NewAside = {
    block,
    scope: 'paragraph',
    kind: input.kind ?? 'explain',
    title: input.title.trim(),
    body: input.body,
    outside: [],
    by: input.by,
    explorerId: input.explorerId ?? null,
    sourceThreadId: input.sourceThreadId ?? null,
  }
  if (!entry.title) throw new Error('An aside needs a title')
  if (!entry.body.trim()) throw new Error('An aside needs a note')
  const { errors, cites } = await checkEntry(db, bookId, book.notebookId, entry, book.blocks)
  if (errors.length > 0) throw new Error(errors.join('\n'))
  const [id = ''] = insertAsides(db, bookId, book.notebookId, [{ entry, cites }], now)
  return { id, bookId, block, file: book.blocks.get(block)?.file ?? '' }
}

const storedCites = z.array(z.object({ ref: z.string(), hash: z.string() }))
const storedOutside = z.array(
  z.object({ title: z.string(), url: z.string(), by: z.string().nullable() }),
)

const rowSchema = z.object({
  id: z.string(),
  book_id: z.string(),
  block_id: z.string(),
  scope: z.enum(['paragraph', 'section', 'chapter']),
  kind: z.enum(['explain', 'update']),
  title: z.string(),
  body: z.string(),
  cites_json: z.string(),
  outside_json: z.string(),
  source_thread_id: z.string().nullable(),
  explorer_found: z.string().nullable(),
  explorer_title: z.string().nullable(),
  explorer_caption: z.string().nullable(),
  explorer_kit: z.string().nullable(),
  created_at: z.string(),
  created_by: z.string(),
})

/**
 * A book's asides, in the order they were written, each placed and checked against the book as
 * it is now. With a chapter, only the asides that show in it.
 */
export async function listAsides(
  db: DatabaseSync,
  bookId: string,
  chapter?: string,
): Promise<AsideDto[]> {
  const { blocks } = await openBook(db, bookId)
  const rows = db
    .prepare(
      `SELECT a.*, e.id AS explorer_found, e.title AS explorer_title, e.caption AS explorer_caption,
         e.kit_version AS explorer_kit
       FROM asides a LEFT JOIN explorers e ON e.id = a.explorer_id
       WHERE a.book_id = ? ORDER BY a.created_at, a.rowid`,
    )
    .all(bookId)
  const asides: AsideDto[] = []
  for (const raw of rows) {
    const row = rowSchema.parse(raw)
    const cites = storedCites.parse(JSON.parse(row.cites_json))
    const own = blocks.get(row.block_id)
    // Where it was written, from its own block's stored ref, when the block is gone.
    const writtenIn = cites[0] ? parseRef(cites[0].ref).path : ''
    const file = own?.file ?? writtenIn
    if (chapter && !file.startsWith(`${chapter}/`)) continue
    const stale = cites.some((c) => {
      const block = blocks.get(parseRef(c.ref).block ?? '')
      return !block || block.hash !== c.hash
    })
    asides.push({
      id: row.id,
      bookId: row.book_id,
      block: row.block_id,
      file,
      scope: row.scope,
      kind: row.kind,
      title: row.title,
      body: row.body,
      cites: cites.map((c) => c.ref),
      outside: storedOutside.parse(JSON.parse(row.outside_json)),
      explorer: row.explorer_found
        ? {
            id: row.explorer_found,
            title: row.explorer_title ?? '',
            caption: row.explorer_caption ?? '',
            kitVersion: row.explorer_kit ?? '',
          }
        : null,
      sourceThreadId: row.source_thread_id,
      createdAt: row.created_at,
      createdBy: row.created_by,
      stale,
      missing: !own,
    })
  }
  return asides
}

/** Removes one aside by id; false when there is none. */
export function removeAside(db: DatabaseSync, id: string): boolean {
  return db.prepare('DELETE FROM asides WHERE id = ?').run(id).changes > 0
}
