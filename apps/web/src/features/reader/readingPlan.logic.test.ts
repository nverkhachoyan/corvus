import type { ReadingPlanDto } from '@corvus/shared/books'
import { describe, expect, it } from 'vitest'
import {
  formatPlanDate,
  planPace,
  planReviewMeta,
  plansToReadToday,
  planToday,
  readingTodayCount,
  sectionsLeftToday,
} from './readingPlan.logic.ts'

const section = (n: number) => ({
  chapter: 'ch06',
  chapterTitle: 'Files',
  file: `ch06/0${n}-s.md`,
  title: `Section ${n}`,
})

function plan(over: Partial<ReadingPlanDto> = {}): ReadingPlanDto {
  return {
    bookId: 'bk',
    bookTitle: 'Book',
    finishBy: '2027-01-20',
    totalSections: 40,
    sectionsLeft: 23,
    daysLeft: 9,
    todayTarget: 3,
    openedToday: 0,
    everyDays: 1,
    nextReadingDay: null,
    next: [section(1), section(2), section(3)],
    ...over,
  }
}

describe('reading plan copy', () => {
  it('formats the finish date on the local calendar', () => {
    expect(formatPlanDate('2027-01-20')).toBe('Wed, Jan 20')
    expect(formatPlanDate('soon')).toBe('soon')
  })

  it('describes the pace, the last day and a passed date', () => {
    expect(planPace(plan())).toBe('23 of 40 sections left · 9 days · about 3 a day')
    expect(planPace(plan({ daysLeft: 1 }))).toBe('23 of 40 sections left · last day')
    expect(planPace(plan({ daysLeft: 0 }))).toBe('The date has passed · 23 of 40 sections left')
    expect(planPace(plan({ sectionsLeft: 0 }))).toBe('Every one of its 40 sections opened.')
  })

  it('spaces out a plan with more days than sections', () => {
    const sparse = plan({
      totalSections: 5,
      sectionsLeft: 4,
      daysLeft: 29,
      todayTarget: 0,
      everyDays: 7,
      nextReadingDay: '2027-01-20',
      next: [],
    })
    expect(planPace(sparse)).toBe('4 of 5 sections left · 29 days · about 1 every 7 days')
    expect(planToday(sparse)).toBe('Nothing to read today. Next section: Wed, Jan 20.')
    expect(planToday({ ...sparse, todayTarget: 1, openedToday: 1, sectionsLeft: 3 })).toBe(
      "Today's reading is done: 1 section opened. Next section: Wed, Jan 20.",
    )
    expect(plansToReadToday([sparse])).toEqual([])
    expect(readingTodayCount([sparse])).toBe(0)
  })

  it("says what is left of today's reading", () => {
    expect(planToday(plan())).toBe('Today: 3 sections.')
    expect(planToday(plan({ openedToday: 1, next: [section(2), section(3)] }))).toBe(
      'Today: 2 more (1 read).',
    )
    expect(planToday(plan({ openedToday: 3, next: [] }))).toBe(
      "Today's reading is done: 3 sections opened.",
    )
    expect(planToday(plan({ todayTarget: 0, next: [] }))).toBe("Today's reading is done.")
    expect(planToday(plan({ daysLeft: 0, todayTarget: 23 }))).toBe('Still to read: 23 sections.')
    expect(planToday(plan({ sectionsLeft: 0, next: [] }))).toBeNull()
  })

  it('counts past the five sections the plan lists', () => {
    expect(sectionsLeftToday(plan({ todayTarget: 8, openedToday: 1 }))).toBe(7)
    expect(sectionsLeftToday(plan({ sectionsLeft: 2, todayTarget: 8 }))).toBe(2)
  })

  it('lists only plans with reading left today for Daily review', () => {
    const done = plan({ bookId: 'done', next: [] })
    expect(plansToReadToday([done, plan()]).map((p) => p.bookId)).toEqual(['bk'])
    expect(planReviewMeta(plan())).toBe('3 sections today · finish by Wed, Jan 20')
    expect(planReviewMeta(plan({ daysLeft: 0, todayTarget: 23 }))).toBe(
      '23 sections left · the finish date has passed',
    )
  })

  it('counts the sections left today across plans for the Library', () => {
    const done = plan({ bookId: 'done', next: [], todayTarget: 2, openedToday: 2 })
    const other = plan({ bookId: 'other', todayTarget: 8, openedToday: 1 })
    expect(readingTodayCount([done, plan(), other])).toBe(10)
    expect(readingTodayCount([])).toBe(0)
  })
})
