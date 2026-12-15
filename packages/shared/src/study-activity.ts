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
