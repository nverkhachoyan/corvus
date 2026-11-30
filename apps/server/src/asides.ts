/**
 * Asides (ADR-0013): Corvus's additions to a book, rows in corvus.db hung from one of its blocks
 * and never written into it. An aside is added only at the learner's request, so adding one is
 * the confirmation. Every entry of a batch is checked before any is written: its block exists,
 * every ref it cites resolves, and its explorer and preset are in the catalog. Each cited book
 * block is stored with its text hash, so an aside whose passage changed shows as stale.
 */
import { randomBytes } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import type { AsideDto, ExplorerPreset } from '@corvus/shared'
import { checkExplorerPreset } from '@corvus/shared/explorers'
import { parse as parseYaml } from 'yaml'
import { z } from 'zod'
import { type BookBlock, bookBlocks } from './books.ts'
import { checkCitations } from './generators/citations.ts'
import { getSource, listSources, loadSource } from './registry.ts'
import { parseRef } from './sources/index.ts'

const outsideSchema = z.object({
  title: z.string().min(1),
  url: z.url(),
  by: z.string().nullish(),
})

const explorerSchema = z.object({
  name: z.string().min(1),
  preset: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])).default({}),
  sentence: z.string().min(1),
})

export const asideEntrySchema = z.object({
  block: z.string().regex(/^b[0-9a-f]{6,}$/, 'a block id looks like b5d20aa'),
  scope: z.enum(['paragraph', 'section', 'chapter']).default('paragraph'),
  kind: z.enum(['explain', 'update']).default('explain'),
  title: z.string().min(1),
  body: z.string().min(1),
  outside: z.array(outsideSchema).default([]),
  explorer: explorerSchema.nullish(),
  by: z.string().min(1).default('corvus'),
})

export type AsideEntry = z.infer<typeof asideEntrySchema>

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

const presetStrings = (preset: Record<string, string | number | boolean>): ExplorerPreset =>
  Object.fromEntries(Object.entries(preset).map(([k, v]) => [k, String(v)]))

type StoredCite = { ref: string; hash: string }

/** Problems with one entry against the book as it is now; the cites to store when there are none. */
async function checkEntry(
  db: DatabaseSync,
  bookId: string,
  notebookId: string,
  entry: AsideEntry,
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

  if (entry.explorer) {
    for (const problem of checkExplorerPreset(
      entry.explorer.name,
      presetStrings(entry.explorer.preset),
    )) {
      errors.push(`explorer: ${problem}`)
    }
  }
  return { errors, cites }
}

/** Adds a batch of asides to a book; nothing is written unless every entry passes. */
export async function addAsides(
  db: DatabaseSync,
  bookId: string,
  entries: readonly AsideEntry[],
  now: () => Date = () => new Date(),
): Promise<string[]> {
  const record = getSource(db, bookId)
  if (record?.kind !== 'book') throw new Error(`Unknown book: ${bookId}`)
  const blocks = await bookBlocks(await loadSource(db, bookId))

  const checked: { entry: AsideEntry; cites: StoredCite[] }[] = []
  const errors: string[] = []
  for (const [i, entry] of entries.entries()) {
    const result = await checkEntry(db, bookId, record.notebookId, entry, blocks)
    errors.push(...result.errors.map((e) => `aside ${i + 1} (${entry.title}): ${e}`))
    checked.push({ entry, cites: result.cites })
  }
  if (errors.length > 0) throw new Error(errors.join('\n'))

  const insert = db.prepare(
    `INSERT INTO asides (id, notebook_id, book_id, block_id, scope, kind, title, body, cites_json,
       outside_json, explorer_json, created_at, created_by)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  )
  const ids: string[] = []
  db.exec('BEGIN')
  try {
    for (const { entry, cites } of checked) {
      const id = randomBytes(4).toString('hex')
      insert.run(
        id,
        record.notebookId,
        bookId,
        entry.block,
        entry.scope,
        entry.kind,
        entry.title,
        entry.body.trim(),
        JSON.stringify(cites),
        JSON.stringify(entry.outside.map((o) => ({ ...o, by: o.by ?? null }))),
        entry.explorer
          ? JSON.stringify({ ...entry.explorer, preset: presetStrings(entry.explorer.preset) })
          : null,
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

const storedCites = z.array(z.object({ ref: z.string(), hash: z.string() }))
const storedOutside = z.array(
  z.object({ title: z.string(), url: z.string(), by: z.string().nullable() }),
)
const storedExplorer = z
  .object({ name: z.string(), preset: z.record(z.string(), z.string()), sentence: z.string() })
  .nullable()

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
  explorer_json: z.string().nullable(),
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
  const record = getSource(db, bookId)
  if (record?.kind !== 'book') throw new Error(`Unknown book: ${bookId}`)
  const blocks = await bookBlocks(await loadSource(db, bookId))
  const rows = db
    .prepare('SELECT * FROM asides WHERE book_id = ? ORDER BY created_at, rowid')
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
      explorer: storedExplorer.parse(row.explorer_json ? JSON.parse(row.explorer_json) : null),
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
