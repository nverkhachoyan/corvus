import type { DatabaseSync } from 'node:sqlite'
import type { BookDto, PlanSectionDto, ReadingPlanDto } from '@corvus/shared/books'
import { z } from 'zod'
import { listSources, loadSource } from '../registry.ts'
import { bookProgress } from './annotations.ts'
import { readBook } from './meta.ts'

const MAX_NEXT = 5
const MAX_PLAN_DAYS = 5 * 366
const DAY_MS = 24 * 60 * 60 * 1000

/** The learner's day: its date and the moment it began, both on their clock. */
export type PlanDay = { date: string; since: Date }

const planRow = z.object({ book_id: z.string(), finish_by: z.string() })

/** Whole days from one YYYY-MM-DD date to another; NaN when either isn't a real date. */
export function daysBetween(from: string, to: string): number {
  const a = calendarDay(from)
  const b = calendarDay(to)
  return a === null || b === null ? Number.NaN : Math.round((b - a) / DAY_MS)
}

function calendarDay(date: string): number | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return null
  const ms = Date.parse(`${date}T00:00:00Z`)
  return Number.isNaN(ms) || new Date(ms).toISOString().slice(0, 10) !== date ? null : ms
}

export function isCalendarDate(date: string): boolean {
  return calendarDay(date) !== null
}

/** The date of `now` on this machine's clock, for plans the agent reads or sets. */
export function localPlanDay(now: Date): PlanDay {
  const pad = (n: number) => String(n).padStart(2, '0')
  return {
    date: `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`,
    since: new Date(now.getFullYear(), now.getMonth(), now.getDate()),
  }
}

/** Why a finish date can't be used from `today`, or null when it can. */
export function finishByProblem(finishBy: string, today: string): string | null {
  if (!isCalendarDate(finishBy)) return `${finishBy} is not a date; use YYYY-MM-DD.`
  const days = daysBetween(today, finishBy)
  if (days < 0) return `${finishBy} has already passed (today is ${today}).`
  if (days > MAX_PLAN_DAYS) return `${finishBy} is more than five years away.`
  return null
}

export function setReadingPlan(
  db: DatabaseSync,
  input: { notebookId: string; bookId: string; finishBy: string },
  now: () => Date = () => new Date(),
): void {
  if (!isCalendarDate(input.finishBy)) throw new Error(`${input.finishBy} is not a date.`)
  const at = now().toISOString()
  db.prepare(
    `INSERT INTO reading_plans (book_id, notebook_id, finish_by, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?)
     ON CONFLICT (book_id) DO UPDATE SET finish_by = excluded.finish_by,
       updated_at = excluded.updated_at`,
  ).run(input.bookId, input.notebookId, input.finishBy, at, at)
}

/** A book's finish date, or null when it has no plan. */
export function bookFinishBy(db: DatabaseSync, bookId: string): string | null {
  const row = db.prepare('SELECT finish_by FROM reading_plans WHERE book_id = ?').get(bookId)
  return row ? String(row.finish_by) : null
}

export function clearReadingPlan(db: DatabaseSync, bookId: string): boolean {
  return db.prepare('DELETE FROM reading_plans WHERE book_id = ?').run(bookId).changes > 0
}

/** Where a book stands against its finish date on `day`. */
export function planStatus(
  db: DatabaseSync,
  book: BookDto,
  finishBy: string,
  day: PlanDay,
): ReadingPlanDto {
  const opened = new Set(bookProgress(db, book.id).flatMap((p) => p.opened))
  const openedSince = new Set(
    db
      .prepare('SELECT file FROM section_opens WHERE book_id = ? AND opened_at >= ?')
      .all(book.id, day.since.toISOString())
      .map((row) => String(row.file)),
  )
  const sections = book.chapters.flatMap((chapter) =>
    chapter.sections.map(
      (s): PlanSectionDto => ({
        chapter: chapter.id,
        chapterTitle: chapter.title,
        file: s.file,
        title: s.title,
      }),
    ),
  )
  const unread = sections.filter((s) => !opened.has(s.file))
  const openedToday = sections.filter((s) => opened.has(s.file) && openedSince.has(s.file)).length
  const daysLeft = Math.max(0, daysBetween(day.date, finishBy) + 1)
  const todayTarget =
    daysLeft === 0
      ? unread.length + openedToday
      : Math.ceil((unread.length + openedToday) / daysLeft)
  const stillToday = Math.min(unread.length, Math.max(0, todayTarget - openedToday))
  return {
    bookId: book.id,
    bookTitle: book.title,
    finishBy,
    totalSections: sections.length,
    sectionsLeft: unread.length,
    daysLeft,
    todayTarget,
    openedToday,
    next: unread.slice(0, Math.min(stillToday, MAX_NEXT)),
  }
}

/** Every reading plan in a notebook, as it stands on `day`; books that no longer open are left out. */
export async function notebookPlans(
  db: DatabaseSync,
  notebookId: string,
  day: PlanDay,
): Promise<ReadingPlanDto[]> {
  const finishBy = new Map(
    db
      .prepare('SELECT book_id, finish_by FROM reading_plans WHERE notebook_id = ?')
      .all(notebookId)
      .map((raw) => planRow.parse(raw))
      .map((row) => [row.book_id, row.finish_by]),
  )
  if (finishBy.size === 0) return []
  const plans: ReadingPlanDto[] = []
  for (const record of listSources(db, notebookId)) {
    const date = finishBy.get(record.id)
    if (record.kind !== 'book' || date === undefined) continue
    let book: BookDto
    try {
      book = await readBook(await loadSource(db, record.id))
    } catch {
      continue
    }
    plans.push(planStatus(db, book, date, day))
  }
  return plans.sort((a, b) => a.finishBy.localeCompare(b.finishBy))
}

/** One line on a book's plan for the agent. */
export function planLine(plan: ReadingPlanDto, today: string): string {
  const head = `Reading plan: finish by ${plan.finishBy}, ${plan.sectionsLeft} of ${plan.totalSections} sections not opened yet`
  if (plan.sectionsLeft === 0) return `${head}; every section has been opened.`
  if (plan.daysLeft === 0) {
    return `${head}; the date has passed (today is ${today}). Ask whether to set a new date.`
  }
  const days = `${plan.daysLeft} ${plan.daysLeft === 1 ? 'day' : 'days'} left`
  const next = plan.next[0]
  const todayNote = next
    ? `today: ${plan.next.length} more, next "${next.title}" (${plan.bookId}:${next.file})`
    : `today's ${plan.todayTarget} done`
  return `${head}, ${days}, about ${plan.todayTarget} a day (${todayNote}).`
}
