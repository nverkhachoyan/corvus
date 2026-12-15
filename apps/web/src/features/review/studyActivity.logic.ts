import type { RecallOutcome } from '@corvus/shared/books'
import {
  ACTIVITY_SUMMARY_DAYS,
  type ActivityDayDetailDto,
  type ActivityDayDto,
  type ActivitySectionDto,
  type StudyActivityDto,
  studiedOn,
} from '@corvus/shared/study-activity'

export type ActivityCell = { date: string; level: 0 | 1 | 2 | 3 | 4; label: string }

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`

function dayTotal(day: ActivityDayDto): number {
  return day.cards + day.quizzes + day.recalls + day.sections
}

const dayFormat = new Intl.DateTimeFormat('en-US', {
  weekday: 'short',
  month: 'short',
  day: 'numeric',
  timeZone: 'UTC',
})

const shortFormat = new Intl.DateTimeFormat('en-US', {
  month: 'short',
  day: 'numeric',
  timeZone: 'UTC',
})

const atNoon = (date: string) => new Date(`${date}T12:00:00Z`)

/** Monday 0 … Sunday 6, for a YYYY-MM-DD date. */
function weekdayIndex(date: string): number {
  return (atNoon(date).getUTCDay() + 6) % 7
}

export function dayLabel(day: ActivityDayDto): string {
  const parts: string[] = []
  if (day.cards > 0) parts.push(plural(day.cards, 'card'))
  if (day.quizzes > 0) parts.push(plural(day.quizzes, 'quiz', 'quizzes'))
  if (day.recalls > 0) parts.push(plural(day.recalls, 'recall check'))
  if (day.sections > 0) parts.push(`${plural(day.sections, 'section')} read`)
  return `${dayFormat.format(atNoon(day.date))}: ${parts.length > 0 ? parts.join(', ') : 'nothing studied'}`
}

/** A day's shade from 1 to 4 relative to the busiest day; 0 for a day with nothing. */
function levelOf(total: number, busiest: number): ActivityCell['level'] {
  if (total === 0 || busiest === 0) return 0
  const level = Math.ceil((total / busiest) * 4)
  return level >= 4 ? 4 : level <= 1 ? 1 : level === 2 ? 2 : 3
}

/** The days as calendar weeks, Monday first; null pads the first week before the window and the days after today. */
export function activityWeeks(days: readonly ActivityDayDto[]): (ActivityCell | null)[][] {
  const first = days[0]
  if (!first) return []
  const busiest = Math.max(0, ...days.map(dayTotal))
  const cells: (ActivityCell | null)[] = Array.from(
    { length: weekdayIndex(first.date) },
    () => null,
  )
  for (const day of days) {
    cells.push({ date: day.date, level: levelOf(dayTotal(day), busiest), label: dayLabel(day) })
  }
  while (cells.length % 7 !== 0) cells.push(null)
  const weeks: (ActivityCell | null)[][] = []
  for (let i = 0; i < cells.length; i += 7) weeks.push(cells.slice(i, i + 7))
  return weeks
}

export function streakLine(activity: StudyActivityDto): string {
  const { streak, lastStudied, days } = activity
  const today = days.at(-1)
  const studiedToday = today ? studiedOn(today) : false
  if (streak >= 2) {
    const capped = streak >= days.length ? `${streak}+` : String(streak)
    return studiedToday ? `${capped}-day streak` : `${capped}-day streak, nothing yet today`
  }
  if (streak === 1) return studiedToday ? 'Studied today' : 'Studied yesterday'
  return lastStudied
    ? `Last studied ${shortFormat.format(atNoon(lastStudied))}`
    : 'Nothing studied yet'
}

export function recentLine(activity: StudyActivityDto): string {
  return `Studied ${activity.summary.days} of the last ${ACTIVITY_SUMMARY_DAYS} days`
}

export function gridSummary(activity: StudyActivityDto): string {
  const studied = activity.days.filter(studiedOn).length
  return `Studied on ${studied} of the last ${activity.days.length} days. ${streakLine(activity)}.`
}

export type ActivityFigure = { key: string; value: string; label: string }

/** The last seven days in numbers, leaving out what wasn't done. */
export function recentFigures(activity: StudyActivityDto): ActivityFigure[] {
  const recent = activity.days.slice(-ACTIVITY_SUMMARY_DAYS)
  const sum = (key: 'cards' | 'recalls' | 'sections') =>
    recent.reduce((total, day) => total + day[key], 0)
  const { summary } = activity
  const figures: ActivityFigure[] = []
  const cards = sum('cards')
  if (cards > 0)
    figures.push({ key: 'cards', value: String(cards), label: cards === 1 ? 'card' : 'cards' })
  if (summary.reviews > 0) {
    figures.push({
      key: 'remembered',
      value: `${Math.round((summary.remembered / summary.reviews) * 100)}%`,
      label: 'remembered',
    })
  }
  if (summary.quizQuestions > 0) {
    figures.push({
      key: 'quiz',
      value: `${summary.quizRight}/${summary.quizQuestions}`,
      label: 'quiz answers right',
    })
  }
  const recalls = sum('recalls')
  if (recalls > 0) {
    figures.push({
      key: 'recalls',
      value: String(recalls),
      label: recalls === 1 ? 'recall' : 'recalls',
    })
  }
  const sections = sum('sections')
  if (sections > 0) {
    figures.push({
      key: 'sections',
      value: String(sections),
      label: sections === 1 ? 'section read' : 'sections read',
    })
  }
  return figures
}

export const WEEK_PROMPT =
  'How did my studying go over the last 7 days? Look at what I studied and how much I remembered, and suggest how to pace the next few days.'

const STEP: Record<string, number> = { ArrowUp: -1, ArrowDown: 1, ArrowLeft: -7, ArrowRight: 7 }

/**
 * The day a key moves to on the grid, whose columns are weeks: up and down step a day, left and
 * right a week, Home and End go to the first and last day. Null for any other key.
 */
export function moveDay(dates: readonly string[], current: string, key: string): string | null {
  const index = dates.indexOf(current)
  if (index < 0 || dates.length === 0) return null
  if (key === 'Home') return dates[0] ?? null
  if (key === 'End') return dates.at(-1) ?? null
  const step = STEP[key]
  if (step === undefined) return null
  const next = Math.min(dates.length - 1, Math.max(0, index + step))
  return dates[next] ?? null
}

export function dayHeading(date: string): string {
  return dayFormat.format(atNoon(date))
}

export function quizScores(scores: ActivityDayDetailDto['quizzes'][number]['scores']): string {
  const each = scores.map((s) => `${s.right}/${s.questions}`)
  const last = each.pop()
  if (last === undefined) return ''
  return each.length > 0 ? `${each.join(', ')}, then ${last}` : last
}

export const RECALL_RESULT: Record<RecallOutcome, string> = {
  solid: 'recalled well',
  partial: 'recalled in part',
  shaky: 'shaky',
}

export function sectionName(section: ActivitySectionDto): string {
  return section.sectionTitle ?? 'A section no longer in the book'
}

export function dayIsEmpty(day: ActivityDayDetailDto): boolean {
  return day.decks.length + day.quizzes.length + day.recalls.length + day.sections.length === 0
}

/** Whether the day's sections come from more than one book, so each line names its book. */
export function dayShowsBooks(day: ActivityDayDetailDto): boolean {
  return new Set([...day.recalls, ...day.sections].map((s) => s.bookId)).size > 1
}

/** At most this many sections go to a day quiz, the shakiest first. */
export const DAY_QUIZ_SECTIONS = 8

const QUIZ_FIRST: Record<RecallOutcome | 'read', number> = {
  shaky: 0,
  partial: 1,
  read: 2,
  solid: 3,
}

type DaySection = ActivitySectionDto & { outcome: RecallOutcome | null }

/** Each section the book still has, once, with its last recall that day. */
function daySections(day: ActivityDayDetailDto): DaySection[] {
  const byKey = new Map<string, DaySection>()
  for (const s of day.sections) {
    if (s.chapter) byKey.set(`${s.bookId}:${s.file}`, { ...s, outcome: null })
  }
  for (const r of day.recalls) {
    if (!r.chapter) continue
    const key = `${r.bookId}:${r.file}`
    byKey.delete(key)
    byKey.set(key, { ...r })
  }
  const rank = (s: DaySection) => QUIZ_FIRST[s.outcome ?? 'read']
  return [...byKey.values()].sort((a, b) => rank(a) - rank(b))
}

export function canQuizDay(day: ActivityDayDetailDto): boolean {
  return day.decks.length + day.quizzes.length > 0 || daySections(day).length > 0
}

/**
 * The chat request for a quiz on one day's study: its sections (the shakiest recalls first), the
 * decks rated and the quizzes taken with their scores, so the agent can aim at what slipped.
 */
export function dayQuizPrompt(day: ActivityDayDetailDto): {
  text: string
  sections: ActivitySectionDto[]
} {
  const all = daySections(day)
  const sections = all.slice(0, DAY_QUIZ_SECTIONS)
  const books = dayShowsBooks(day)
  const lines = [`Quiz me on what I studied on ${dayHeading(day.date)}.`]
  if (sections.length > 0) {
    lines.push('Sections:')
    sections.forEach((s, i) => {
      const book = books ? ` (${s.bookTitle})` : ''
      const how = s.outcome ? RECALL_RESULT[s.outcome] : 'read for the first time'
      lines.push(`${i + 1}. ${sectionName(s)}${book} · ${how}`)
    })
    const left = all.length - sections.length
    if (left > 0) lines.push(`(${plural(left, 'more section')} that day; leave them for now.)`)
  }
  if (day.decks.length > 0) {
    lines.push(
      `Flashcards rated: ${day.decks.map((d) => `${d.title} [${d.id}] (${plural(d.cards, 'card')})`).join('; ')}`,
    )
  }
  if (day.quizzes.length > 0) {
    lines.push(
      `Quizzes taken: ${day.quizzes.map((q) => `${q.title} [${q.id}] (${quizScores(q.scores)})`).join('; ')}`,
    )
  }
  return { text: lines.join('\n'), sections }
}
