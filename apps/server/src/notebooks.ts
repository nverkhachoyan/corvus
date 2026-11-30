import type { DatabaseSync } from 'node:sqlite'
import type { OwnedDirs } from './registry.ts'
import { deleteSource, listSources } from './registry.ts'

/** A named workspace with its own sources, chats and library (ADR-0010). */
export type Notebook = { id: string; name: string; createdAt: string }

/** The notebook the 0010 migration moved everything into. */
export const DEFAULT_NOTEBOOK_ID = 'default'

const ID_PATTERN = /^[a-z0-9][a-z0-9-]*$/
const MAX_NAME_LENGTH = 80

function toNotebook(row: Record<string, unknown>): Notebook {
  const { id, name, created_at } = row
  if (typeof id !== 'string' || typeof name !== 'string' || typeof created_at !== 'string') {
    throw new Error('Malformed notebooks row')
  }
  return { id, name, createdAt: created_at }
}

function cleanName(name: string): string {
  const trimmed = name.trim()
  if (trimmed === '') throw new Error('A notebook needs a name')
  if (trimmed.length > MAX_NAME_LENGTH) {
    throw new Error(`A notebook name is at most ${MAX_NAME_LENGTH} characters`)
  }
  return trimmed
}

/** A URL-safe id from a name: "Systems programming in C" → "systems-programming-in-c". */
export function slugify(name: string): string {
  const slug = name
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)
    .replace(/-+$/, '')
  return slug === '' ? 'notebook' : slug
}

export function listNotebooks(db: DatabaseSync): Notebook[] {
  return db.prepare('SELECT * FROM notebooks ORDER BY created_at, id').all().map(toNotebook)
}

export function getNotebook(db: DatabaseSync, id: string): Notebook | null {
  const row = db.prepare('SELECT * FROM notebooks WHERE id = ?').get(id)
  return row ? toNotebook(row) : null
}

/** Creates a notebook. Without an id, one is made from the name, with a number if taken. */
export function createNotebook(db: DatabaseSync, input: { name: string; id?: string }): Notebook {
  const name = cleanName(input.name)
  let id = input.id
  if (id !== undefined) {
    if (!ID_PATTERN.test(id)) throw new Error(`Notebook id must match ${ID_PATTERN}: ${id}`)
    if (getNotebook(db, id)) throw new Error(`Notebook already exists: ${id}`)
  } else {
    const base = slugify(name)
    id = base
    for (let n = 2; getNotebook(db, id); n += 1) id = `${base}-${n}`
  }
  const createdAt = new Date().toISOString()
  db.prepare('INSERT INTO notebooks (id, name, created_at) VALUES (?, ?, ?)').run(
    id,
    name,
    createdAt,
  )
  return { id, name, createdAt }
}

export function renameNotebook(db: DatabaseSync, id: string, name: string): Notebook | null {
  const changes = db.prepare('UPDATE notebooks SET name = ? WHERE id = ?').run(cleanName(name), id)
  return changes.changes > 0 ? getNotebook(db, id) : null
}

/**
 * Deletes a notebook with its chats and library. Its sources are unregistered first, so
 * Corvus's own copies of uploads and guides go too; the learner's repos are never touched.
 * Returns the ids of the removed sources, so the caller can stop their watchers.
 */
export async function deleteNotebook(
  db: DatabaseSync,
  id: string,
  dirs: OwnedDirs,
): Promise<string[] | null> {
  if (!getNotebook(db, id)) return null
  const removed: string[] = []
  for (const source of listSources(db, id)) {
    await deleteSource(db, source.id, dirs)
    removed.push(source.id)
  }
  db.prepare('DELETE FROM notebooks WHERE id = ?').run(id)
  return removed
}
