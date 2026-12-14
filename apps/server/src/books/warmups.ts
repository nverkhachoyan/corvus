import { randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import type { SectionWarmupDto } from '@corvus/shared/books'
import { z } from 'zod'

export const MIN_WARMUP_QUESTIONS = 2
export const MAX_WARMUP_QUESTIONS = 4
export const MAX_WARMUP_QUESTION_LENGTH = 240

const rowSchema = z.object({
  chapter: z.string(),
  file: z.string(),
  questions: z.string(),
  created_at: z.string(),
})

const questionsSchema = z.array(z.string())

/** The newest warm-up of each section of a book. */
export function bookWarmups(db: DatabaseSync, bookId: string): SectionWarmupDto[] {
  const rows = db
    .prepare(
      `SELECT chapter, file, questions, created_at FROM section_warmups
       WHERE book_id = ? ORDER BY created_at DESC, rowid DESC`,
    )
    .all(bookId)
    .map((raw) => rowSchema.parse(raw))
  const byFile = new Map<string, SectionWarmupDto>()
  for (const row of rows) {
    if (byFile.has(row.file)) continue
    byFile.set(row.file, {
      chapter: row.chapter,
      file: row.file,
      questions: questionsSchema.parse(JSON.parse(row.questions)),
      createdAt: row.created_at,
    })
  }
  return [...byFile.values()]
}

export function recordWarmup(
  db: DatabaseSync,
  input: {
    notebookId: string
    bookId: string
    chapter: string
    file: string
    questions: readonly string[]
    threadId: string | null
  },
  now: () => Date = () => new Date(),
): SectionWarmupDto {
  const questions = input.questions.map((q) => q.trim()).filter((q) => q.length > 0)
  if (questions.length < MIN_WARMUP_QUESTIONS) {
    throw new Error(`A warm-up needs at least ${MIN_WARMUP_QUESTIONS} questions.`)
  }
  const createdAt = now().toISOString()
  db.prepare(
    `INSERT INTO section_warmups (id, notebook_id, book_id, chapter, file, questions, thread_id,
       created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    randomUUID(),
    input.notebookId,
    input.bookId,
    input.chapter,
    input.file,
    JSON.stringify(questions),
    input.threadId,
    createdAt,
  )
  return { chapter: input.chapter, file: input.file, questions, createdAt }
}
