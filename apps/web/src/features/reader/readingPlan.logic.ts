import type { ReadingPlanDto } from '@corvus/shared/books'

function plural(n: number, noun: string): string {
  return `${n} ${noun}${n === 1 ? '' : 's'}`
}

/** A plan date (YYYY-MM-DD) as the learner reads it, e.g. "Wed, Jan 20". */
export function formatPlanDate(date: string): string {
  const [y, m, d] = date.split('-').map(Number)
  if (!y || !m || !d) return date
  return new Date(y, m - 1, d).toLocaleDateString('en-US', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
  })
}

/** Sections still to open today to keep the pace (`next` lists at most five of them). */
export function sectionsLeftToday(plan: ReadingPlanDto): number {
  return Math.min(plan.sectionsLeft, Math.max(0, plan.todayTarget - plan.openedToday))
}

export function planPace(plan: ReadingPlanDto): string {
  if (plan.sectionsLeft === 0)
    return `Every one of its ${plural(plan.totalSections, 'section')} opened.`
  const left = `${plan.sectionsLeft} of ${plan.totalSections} sections left`
  if (plan.daysLeft === 0) return `The date has passed · ${left}`
  if (plan.daysLeft === 1) return `${left} · last day`
  const pace =
    plan.everyDays > 1 ? `about 1 every ${plan.everyDays} days` : `about ${plan.todayTarget} a day`
  return `${left} · ${plan.daysLeft} days · ${pace}`
}

export function planToday(plan: ReadingPlanDto): string | null {
  if (plan.sectionsLeft === 0) return null
  const left = sectionsLeftToday(plan)
  if (left === 0) {
    const next =
      plan.everyDays > 1 && plan.nextReadingDay
        ? ` Next section: ${formatPlanDate(plan.nextReadingDay)}.`
        : ''
    if (plan.openedToday > 0) {
      return `Today's reading is done: ${plural(plan.openedToday, 'section')} opened.${next}`
    }
    return plan.todayTarget === 0 && next
      ? `Nothing to read today.${next}`
      : "Today's reading is done."
  }
  if (plan.daysLeft === 0) return `Still to read: ${plural(left, 'section')}.`
  return plan.openedToday > 0
    ? `Today: ${left} more (${plan.openedToday} read).`
    : `Today: ${plural(left, 'section')}.`
}

/** The Daily review line under a book with sections to read today. */
export function planReviewMeta(plan: ReadingPlanDto): string {
  const today = plural(sectionsLeftToday(plan), 'section')
  return plan.daysLeft === 0
    ? `${today} left · the finish date has passed`
    : `${today} today · finish by ${formatPlanDate(plan.finishBy)}`
}

/** Sections still to read today across every plan. */
export function readingTodayCount(plans: readonly ReadingPlanDto[]): number {
  return plansToReadToday(plans).reduce((n, plan) => n + sectionsLeftToday(plan), 0)
}

/** Plans with reading left for today, soonest finish date first. */
export function plansToReadToday(plans: readonly ReadingPlanDto[]): ReadingPlanDto[] {
  return plans.filter((p) => p.next.length > 0)
}
