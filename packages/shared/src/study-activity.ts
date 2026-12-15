import type { RecallOutcome } from './books.ts'

/** How many days of study the activity view covers, today included. */
export const ACTIVITY_DAYS = 84
/** The window of the numbers summary, today included. */
export const ACTIVITY_SUMMARY_DAYS = 7

export type ActivityDayDto = {
  /** YYYY-MM-DD on the learner's clock. */
  date: string
  /** Cards rated in spaced review plus cards marked in a deck pass. */
  cards: number
  quizzes: number
  recalls: number
  /** Sections opened for the first time. */
  sections: number
}

export type StudyActivityDto = {
  /** Oldest first, one entry for each of the last ACTIVITY_DAYS days, ending today. */
  days: ActivityDayDto[]
  /** Days in a row with any study, ending today, or yesterday while today is still empty. */
  streak: number
  /** The last day with any study, or null when nothing in the window. */
  lastStudied: string | null
  /** Over the last ACTIVITY_SUMMARY_DAYS days. */
  summary: {
    days: number
    /** Spaced-review ratings of cards that had left learning, and how many weren't Again. */
    reviews: number
    remembered: number
    quizQuestions: number
    quizRight: number
  }
}

export function studiedOn(day: ActivityDayDto): boolean {
  return day.cards + day.quizzes + day.recalls + day.sections > 0
}

export type ActivitySectionDto = {
  bookId: string
  /** The book's id when the book can't be read. */
  bookTitle: string
  /** Null when the book no longer has this section (re-added or re-split) or can't be read. */
  chapter: string | null
  file: string
  sectionTitle: string | null
}

/** What was studied on one of the learner's days, oldest first within each list. */
export type ActivityDayDetailDto = {
  date: string
  /** Decks with cards rated in spaced review or marked in a pass that day. */
  decks: { id: string; title: string; cards: number }[]
  /** Quizzes taken that day, with each attempt's score in the order they were taken. */
  quizzes: { id: string; title: string; scores: { right: number; questions: number }[] }[]
  recalls: (ActivitySectionDto & { outcome: RecallOutcome })[]
  /** Sections opened for the first time that day. */
  sections: ActivitySectionDto[]
}

const ACTIVITY_DATE = /^\d{4}-\d{2}-\d{2}$/

/** A real calendar date written YYYY-MM-DD. */
export function isActivityDate(date: string): boolean {
  if (!ACTIVITY_DATE.test(date)) return false
  const at = new Date(`${date}T00:00:00Z`)
  return !Number.isNaN(at.getTime()) && at.toISOString().slice(0, 10) === date
}
