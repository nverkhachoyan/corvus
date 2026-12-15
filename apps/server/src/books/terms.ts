import { randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import type { BookTermDto } from '@corvus/shared/books'
import { z } from 'zod'

export const MAX_TERMS_PER_SAVE = 12
export const MAX_TERM_LENGTH = 80
export const MAX_DEFINITION_LENGTH = 400

// Only Latin, Greek and Cyrillic accent marks, as in search: other scripts keep their vowel signs.
const ACCENT_MARKS = /[̀-ͯ]/g

export function termKey(term: string): string {
  return term.normalize('NFKD').replace(ACCENT_MARKS, '').toLowerCase().replace(/\s+/g, ' ').trim()
}

const rowSchema = z.object({
  id: z.string(),
  term: z.string(),
  definition: z.string(),
  chapter: z.string(),
  file: z.string(),
  block: z.string(),
  created_at: z.string(),
  updated_at: z.string(),
})

const toDto = (row: z.infer<typeof rowSchema>): BookTermDto => ({
  id: row.id,
  term: row.term,
  definition: row.definition,
  chapter: row.chapter,
  file: row.file,
  block: row.block,
  createdAt: row.created_at,
  updatedAt: row.updated_at,
})

const COLUMNS = 'id, term, definition, chapter, file, block, created_at, updated_at'

/** A book's key terms in alphabetical order. */
export function bookTerms(db: DatabaseSync, bookId: string): BookTermDto[] {
  return db
    .prepare(`SELECT ${COLUMNS} FROM book_terms WHERE book_id = ? ORDER BY term_key`)
    .all(bookId)
    .map((raw) => toDto(rowSchema.parse(raw)))
}

export type TermInput = {
  term: string
  definition: string
  chapter: string
  file: string
  block: string
}

/** Saves terms for a book; a term the book already has (case and accents aside) is replaced. */
export function saveTerms(
  db: DatabaseSync,
  input: {
    notebookId: string
    bookId: string
    threadId: string | null
    terms: readonly TermInput[]
  },
  now: () => Date = () => new Date(),
): { saved: BookTermDto[]; updated: number } {
  const byKey = new Map<string, TermInput>()
  for (const t of input.terms) {
    const term = t.term.replace(/\s+/g, ' ').trim()
    const definition = t.definition.trim()
    if (!term || !definition) throw new Error('A key term needs a term and a definition.')
    byKey.set(termKey(term), { ...t, term, definition })
  }
  const existing = db.prepare('SELECT 1 FROM book_terms WHERE book_id = ? AND term_key = ?')
  const upsert = db.prepare(
    `INSERT INTO book_terms (id, notebook_id, book_id, term, term_key, definition, chapter, file,
       block, thread_id, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT (book_id, term_key) DO UPDATE SET term = excluded.term,
       definition = excluded.definition, chapter = excluded.chapter, file = excluded.file,
       block = excluded.block, thread_id = excluded.thread_id, updated_at = excluded.updated_at
     RETURNING ${COLUMNS}`,
  )
  const at = now().toISOString()
  const saved: BookTermDto[] = []
  let updated = 0
  db.exec('BEGIN')
  try {
    for (const [key, t] of byKey) {
      if (existing.get(input.bookId, key)) updated++
      const row = upsert.get(
        randomUUID(),
        input.notebookId,
        input.bookId,
        t.term,
        key,
        t.definition,
        t.chapter,
        t.file,
        t.block,
        input.threadId,
        at,
        at,
      )
      saved.push(toDto(rowSchema.parse(row)))
    }
    db.exec('COMMIT')
  } catch (err) {
    db.exec('ROLLBACK')
    throw err
  }
  return { saved, updated }
}

export function removeTerm(db: DatabaseSync, bookId: string, id: string): boolean {
  return (
    db.prepare('DELETE FROM book_terms WHERE id = ? AND book_id = ?').run(id, bookId).changes > 0
  )
}
