import { randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import {
  type DueRecallDto,
  type DueRecallsResponse,
  RECALL_OUTCOMES,
  type RecallOutcome,
  type SectionRecallDto,
} from '@corvus/shared/books'
import { z } from 'zod'
import { listSources, loadSource } from '../registry.ts'
import { readBook } from './meta.ts'

export const MAX_GAPS_LENGTH = 300
const MAX_RECALL_INTERVAL_DAYS = 60
const INTERVAL_DAYS: Record<RecallOutcome, number> = { shaky: 1, partial: 3, solid: 7 }
const DAY_MS = 24 * 60 * 60 * 1000

type Attempt = { outcome: RecallOutcome; peeked: boolean; at: number }

// A solid recall written while looking back at the text is scheduled like a partial one.
function counted(attempt: Attempt): RecallOutcome {
  return attempt.outcome === 'solid' && attempt.peeked ? 'partial' : attempt.outcome
}

// A solid recall after a solid one grows the interval by the time that actually passed, up to
// double, so recalling again before the section is due doesn't push it further out.
function grownInterval(interval: number, elapsedDays: number): number {
  const grown = Math.round(interval + Math.max(0, elapsedDays))
  return Math.min(MAX_RECALL_INTERVAL_DAYS, 2 * interval, grown)
}

/** Days until a section should be recalled again, from its attempts oldest first. */
export function recallIntervalDays(attempts: readonly Attempt[]): number {
  let interval = 0
  let previous: Attempt | undefined
  for (const attempt of attempts) {
    const outcome = counted(attempt)
    interval =
      outcome === 'solid' && previous && counted(previous) === 'solid'
        ? grownInterval(interval, (attempt.at - previous.at) / DAY_MS)
        : INTERVAL_DAYS[outcome]
    previous = attempt
  }
  return interval
}

const rowSchema = z.object({
  chapter: z.string(),
  file: z.string(),
  outcome: z.enum(RECALL_OUTCOMES),
  peeked: z.number(),
  gaps: z.string(),
  recalled_at: z.string(),
})

/** Each recalled section of a book, most recently recalled first. */
export function bookRecalls(db: DatabaseSync, bookId: string): SectionRecallDto[] {
  const rows = db
    .prepare(
      `SELECT chapter, file, outcome, peeked, gaps, recalled_at FROM section_recalls
       WHERE book_id = ? ORDER BY file, recalled_at, rowid`,
    )
    .all(bookId)
    .map((raw) => rowSchema.parse(raw))
  const byFile = new Map<string, z.infer<typeof rowSchema>[]>()
  for (const row of rows) byFile.set(row.file, [...(byFile.get(row.file) ?? []), row])
  const recalls: SectionRecallDto[] = []
  for (const [file, attempts] of byFile) {
    const last = attempts.at(-1)
    if (!last) continue
    const days = recallIntervalDays(
      attempts.map((a) => ({
        outcome: a.outcome,
        peeked: a.peeked === 1,
        at: Date.parse(a.recalled_at),
      })),
    )
    recalls.push({
      chapter: last.chapter,
      file,
      outcome: last.outcome,
      peeked: last.peeked === 1,
      gaps: last.gaps,
      recalledAt: last.recalled_at,
      attempts: attempts.length,
      dueAt: new Date(Date.parse(last.recalled_at) + days * DAY_MS).toISOString(),
    })
  }
  return recalls.sort((a, b) => b.recalledAt.localeCompare(a.recalledAt))
}

/** Recalled sections whose next recall is due by `now`, longest overdue first. */
export function dueRecalls(recalls: readonly SectionRecallDto[], now: Date): SectionRecallDto[] {
  return recalls
    .filter((r) => Date.parse(r.dueAt) <= now.getTime())
    .sort((a, b) => a.dueAt.localeCompare(b.dueAt))
}

/**
 * Every due section recall in a notebook's books, for Daily review. Recalls of sections the
 * book no longer has (it was re-added) and books that can't be read are left out.
 */
export async function notebookDueRecalls(
  db: DatabaseSync,
  notebookId: string,
  now: Date,
): Promise<DueRecallsResponse> {
  const items: DueRecallDto[] = []
  let nextDueAt: string | null = null
  for (const record of listSources(db, notebookId)) {
    if (record.kind !== 'book') continue
    const recalls = bookRecalls(db, record.id)
    if (recalls.length === 0) continue
    let book: Awaited<ReturnType<typeof readBook>>
    try {
      book = await readBook(await loadSource(db, record.id))
    } catch {
      continue
    }
    const sections = new Map(
      book.chapters.flatMap((chapter) => chapter.sections.map((s) => [s.file, { chapter, s }])),
    )
    for (const recall of recalls) {
      const found = sections.get(recall.file)
      if (!found) continue
      if (Date.parse(recall.dueAt) > now.getTime()) {
        if (!nextDueAt || recall.dueAt < nextDueAt) nextDueAt = recall.dueAt
        continue
      }
      items.push({
        ...recall,
        chapter: found.chapter.id,
        bookId: record.id,
        bookTitle: book.title,
        chapterTitle: found.chapter.title,
        sectionTitle: found.s.title,
      })
    }
  }
  items.sort((a, b) => a.dueAt.localeCompare(b.dueAt))
  return { items, nextDueAt }
}

export function recordRecall(
  db: DatabaseSync,
  input: {
    notebookId: string
    bookId: string
    chapter: string
    file: string
    outcome: RecallOutcome
    peeked: boolean
    gaps: string
    threadId: string | null
  },
  now: () => Date = () => new Date(),
): SectionRecallDto {
  db.prepare(
    `INSERT INTO section_recalls (id, notebook_id, book_id, chapter, file, outcome, peeked, gaps,
       thread_id, recalled_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    randomUUID(),
    input.notebookId,
    input.bookId,
    input.chapter,
    input.file,
    input.outcome,
    input.peeked ? 1 : 0,
    input.gaps.trim().slice(0, MAX_GAPS_LENGTH),
    input.threadId,
    now().toISOString(),
  )
  const saved = bookRecalls(db, input.bookId).find((r) => r.file === input.file)
  if (!saved) throw new Error('Recall was not stored')
  return saved
}
