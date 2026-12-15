import type { DatabaseSync } from 'node:sqlite'
import {
  ACTIVITY_DAYS,
  ACTIVITY_SUMMARY_DAYS,
  type ActivityDayDto,
  type StudyActivityDto,
  studiedOn,
} from '@corvus/shared/study-activity'
import { wasInReview } from './artifacts/deck-stats.ts'
import { dateIn, type LearnerZone, startOfDateIn } from './learner-time.ts'

const DAY_MS = 24 * 60 * 60 * 1000

function shiftDate(date: string, days: number): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10)
}

function answeredCount(answersJson: unknown): number {
  if (typeof answersJson !== 'string') return 0
  try {
    const answers: unknown = JSON.parse(answersJson)
    return Array.isArray(answers) ? answers.filter((a) => a !== null).length : 0
  } catch {
    return 0
  }
}

function questionCount(answersJson: unknown): number {
  if (typeof answersJson !== 'string') return 0
  try {
    const answers: unknown = JSON.parse(answersJson)
    return Array.isArray(answers) ? answers.length : 0
  } catch {
    return 0
  }
}

/** The notebook's study over the last ACTIVITY_DAYS days, counted on the learner's clock. */
export function studyActivity(
  db: DatabaseSync,
  notebookId: string,
  now: Date,
  zone: LearnerZone,
): StudyActivityDto {
  const today = dateIn(now, zone)
  const days: ActivityDayDto[] = []
  const byDate = new Map<string, ActivityDayDto>()
  for (let back = ACTIVITY_DAYS - 1; back >= 0; back--) {
    const day = { date: shiftDate(today, -back), cards: 0, quizzes: 0, recalls: 0, sections: 0 }
    days.push(day)
    byDate.set(day.date, day)
  }
  const since = startOfDateIn(days[0]?.date ?? today, zone).toISOString()
  const recent = new Set(days.slice(-ACTIVITY_SUMMARY_DAYS).map((d) => d.date))
  const summary = { days: 0, reviews: 0, remembered: 0, quizQuestions: 0, quizRight: 0 }
  const dayOf = (at: unknown) => byDate.get(dateIn(new Date(String(at)), zone))

  for (const row of db
    .prepare(
      `SELECT r.reviewed_at, r.rating, r.prior_json FROM artifacts a
       JOIN flashcard_reviews r ON r.artifact_id = a.id
       WHERE a.notebook_id = ? AND r.reviewed_at >= ?`,
    )
    .all(notebookId, since)) {
    const day = dayOf(row.reviewed_at)
    if (!day) continue
    day.cards += 1
    if (recent.has(day.date) && wasInReview(row.prior_json)) {
      summary.reviews += 1
      if (row.rating !== 'again') summary.remembered += 1
    }
  }

  for (const row of db
    .prepare(
      `SELECT a.kind, t.answers_json, t.score, t.created_at FROM artifacts a
       JOIN attempts t ON t.artifact_id = a.id
       WHERE a.notebook_id = ? AND t.created_at >= ?`,
    )
    .all(notebookId, since)) {
    const day = dayOf(row.created_at)
    if (!day) continue
    if (row.kind === 'flashcards') {
      day.cards += answeredCount(row.answers_json)
      continue
    }
    day.quizzes += 1
    if (recent.has(day.date)) {
      const questions = questionCount(row.answers_json)
      summary.quizQuestions += questions
      summary.quizRight += Math.round(Number(row.score ?? 0) * questions)
    }
  }

  for (const row of db
    .prepare('SELECT recalled_at FROM section_recalls WHERE notebook_id = ? AND recalled_at >= ?')
    .all(notebookId, since)) {
    const day = dayOf(row.recalled_at)
    if (day) day.recalls += 1
  }

  for (const row of db
    .prepare('SELECT opened_at FROM section_opens WHERE notebook_id = ? AND opened_at >= ?')
    .all(notebookId, since)) {
    const day = dayOf(row.opened_at)
    if (day) day.sections += 1
  }

  let lastStudied: string | null = null
  for (const day of days) if (studiedOn(day)) lastStudied = day.date
  for (const day of days) if (recent.has(day.date) && studiedOn(day)) summary.days += 1

  let streak = 0
  let index = days.length - 1
  const todayDay = days[index]
  if (todayDay && !studiedOn(todayDay)) index -= 1
  for (; index >= 0; index--) {
    const day = days[index]
    if (!day || !studiedOn(day)) break
    streak += 1
  }

  return { days, streak, lastStudied, summary }
}

const counted = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`

/** The digest's "Study rhythm" section, or null when nothing was studied in the window. */
export function studyRhythmDigest(
  db: DatabaseSync,
  notebookId: string,
  now: Date,
  zone: LearnerZone,
): string | null {
  const activity = studyActivity(db, notebookId, now, zone)
  if (!activity.lastStudied) return null
  const lines = ['## Study rhythm']
  const { summary } = activity
  const today = activity.days.at(-1)
  const todayNote = today && studiedOn(today) ? 'studied today' : 'nothing yet today'
  if (summary.days === 0) {
    lines.push(
      `Nothing studied in the last ${ACTIVITY_SUMMARY_DAYS} days; last studied on ${activity.lastStudied}.`,
    )
    return lines.join('\n')
  }
  const streak = activity.streak > 1 ? `, a ${activity.streak}-day streak` : ''
  lines.push(
    `Studied on ${summary.days} of the last ${ACTIVITY_SUMMARY_DAYS} days${streak} (${todayNote}).`,
  )
  const recent = activity.days.slice(-ACTIVITY_SUMMARY_DAYS)
  const total = (key: 'cards' | 'quizzes' | 'recalls' | 'sections') =>
    recent.reduce((sum, d) => sum + d[key], 0)
  const parts: string[] = []
  const cards = total('cards')
  if (cards > 0) {
    const kept =
      summary.reviews > 0
        ? ` (${Math.round((summary.remembered / summary.reviews) * 100)}% of ${counted(summary.reviews, 'review')} of learned cards remembered)`
        : ''
    parts.push(`${counted(cards, 'card')} rated${kept}`)
  }
  const quizzes = total('quizzes')
  if (quizzes > 0) {
    parts.push(
      `${counted(quizzes, 'quiz', 'quizzes')} (${summary.quizRight} of ${counted(summary.quizQuestions, 'question')} right)`,
    )
  }
  const recalls = total('recalls')
  if (recalls > 0) parts.push(counted(recalls, 'recall check'))
  const sections = total('sections')
  if (sections > 0) parts.push(`${counted(sections, 'section')} read for the first time`)
  lines.push(`Last ${ACTIVITY_SUMMARY_DAYS} days: ${parts.join('; ')}.`)
  return lines.join('\n')
}
