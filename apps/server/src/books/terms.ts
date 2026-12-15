import { randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import type { BookTermDto, DueTermDto, DueTermsResponse, TermResult } from '@corvus/shared/books'
import { TERM_RESULTS, termDueAt } from '@corvus/shared/books'
import { z } from 'zod'
import { listSources, loadSource } from '../registry.ts'
import { readBook } from './meta.ts'

export const MAX_TERMS_PER_SAVE = 12
export const MAX_TERM_LENGTH = 80
export const MAX_DEFINITION_LENGTH = 400
export const MAX_TERM_RESULTS = 40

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
  grasp: z.enum(TERM_RESULTS).nullable(),
  tested_count: z.number(),
  slipped_count: z.number(),
  known_streak: z.number(),
  tested_at: z.string().nullable(),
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
  grasp:
    row.grasp && row.tested_at
      ? {
          last: row.grasp,
          tested: row.tested_count,
          slipped: row.slipped_count,
          streak: row.known_streak,
          testedAt: row.tested_at,
        }
      : null,
})

const COLUMNS =
  'id, term, definition, chapter, file, block, created_at, updated_at, grasp, tested_count, ' +
  'slipped_count, known_streak, tested_at'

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

export type TermResultInput = { term: string; result: TermResult }

/**
 * Records how the learner did on each named term of a book. A term named twice keeps its last
 * result; names the book has no term for come back in `unknown`.
 */
export function recordTermResults(
  db: DatabaseSync,
  bookId: string,
  results: readonly TermResultInput[],
  now: () => Date = () => new Date(),
): { recorded: BookTermDto[]; unknown: string[] } {
  const byKey = new Map<string, TermResultInput>()
  for (const r of results) byKey.set(termKey(r.term), r)
  const update = db.prepare(
    `UPDATE book_terms SET grasp = ?, tested_count = tested_count + 1,
       slipped_count = slipped_count + ?,
       known_streak = CASE WHEN ? = 'knew' THEN known_streak + 1 ELSE 0 END, tested_at = ?
     WHERE book_id = ? AND term_key = ?
     RETURNING ${COLUMNS}`,
  )
  const at = now().toISOString()
  const recorded: BookTermDto[] = []
  const unknown: string[] = []
  db.exec('BEGIN')
  try {
    for (const [key, r] of byKey) {
      const row = update.get(r.result, r.result === 'knew' ? 0 : 1, r.result, at, bookId, key)
      if (row) recorded.push(toDto(rowSchema.parse(row)))
      else unknown.push(r.term.trim())
    }
    db.exec('COMMIT')
  } catch (err) {
    db.exec('ROLLBACK')
    throw err
  }
  return { recorded, unknown }
}

/**
 * The key terms due to be tested again across a notebook's books, for Daily review: shaky ones,
 * and ones known since slipping that are back to check they stuck. Terms whose section the book no
 * longer has (it was re-added) and books that can't be read are left out.
 */
export async function notebookDueTerms(
  db: DatabaseSync,
  notebookId: string,
  now: Date,
): Promise<DueTermsResponse> {
  const items: DueTermDto[] = []
  let nextDueAt: string | null = null
  for (const record of listSources(db, notebookId)) {
    if (record.kind !== 'book') continue
    const shaky = bookTerms(db, record.id).flatMap((term) => {
      const dueAt = termDueAt(term)
      return dueAt ? [{ term, dueAt }] : []
    })
    if (shaky.length === 0) continue
    let book: Awaited<ReturnType<typeof readBook>>
    try {
      book = await readBook(await loadSource(db, record.id))
    } catch {
      continue
    }
    const chapters = new Map(
      book.chapters.flatMap((chapter) => chapter.sections.map((s) => [s.file, chapter])),
    )
    for (const { term, dueAt } of shaky) {
      const chapter = chapters.get(term.file)
      if (!chapter) continue
      if (Date.parse(dueAt) > now.getTime()) {
        if (!nextDueAt || dueAt < nextDueAt) nextDueAt = dueAt
        continue
      }
      items.push({
        ...term,
        bookId: record.id,
        bookTitle: book.title,
        chapterTitle: chapter.title,
        dueAt,
      })
    }
  }
  items.sort((a, b) => a.dueAt.localeCompare(b.dueAt) || a.term.localeCompare(b.term))
  return { items, nextDueAt }
}
