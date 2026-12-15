import type { ActivityDayDto, StudyActivityDto } from '@corvus/shared/study-activity'
import { describe, expect, it } from 'vitest'
import {
  activityWeeks,
  canQuizDay,
  DAY_QUIZ_SECTIONS,
  dayHeading,
  dayIsEmpty,
  dayLabel,
  dayQuizPrompt,
  dayShowsBooks,
  gridSummary,
  moveDay,
  quizScores,
  recentFigures,
  recentLine,
  sectionName,
  streakLine,
} from './studyActivity.logic.ts'

const empty = (date: string): ActivityDayDto => ({
  date,
  cards: 0,
  quizzes: 0,
  recalls: 0,
  sections: 0,
})

/** `count` days ending on 2026-12-15 (a Tuesday), oldest first. */
function window(count: number, fill: Record<string, Partial<ActivityDayDto>> = {}) {
  const end = Date.parse('2026-12-15T00:00:00Z')
  return Array.from({ length: count }, (_, i) => {
    const date = new Date(end - (count - 1 - i) * 86_400_000).toISOString().slice(0, 10)
    return { ...empty(date), ...fill[date] }
  })
}

function activity(over: Partial<StudyActivityDto> = {}): StudyActivityDto {
  return {
    days: window(14),
    streak: 0,
    lastStudied: null,
    summary: { days: 0, reviews: 0, remembered: 0, quizQuestions: 0, quizRight: 0 },
    ...over,
  }
}

describe('activityWeeks', () => {
  it('lays days out in Monday-first weeks, padding before the first day and after today', () => {
    // 2026-12-03 is a Thursday, 2026-12-15 a Tuesday.
    const weeks = activityWeeks(window(13))
    expect(weeks).toHaveLength(3)
    expect(weeks.every((w) => w.length === 7)).toBe(true)
    expect(weeks[0]?.slice(0, 3)).toEqual([null, null, null])
    expect(weeks[0]?.[3]?.date).toBe('2026-12-03')
    expect(weeks[2]?.[0]?.date).toBe('2026-12-14')
    expect(weeks[2]?.[1]?.date).toBe('2026-12-15')
    expect(weeks[2]?.slice(2)).toEqual([null, null, null, null, null])
  })

  it('shades each day against the busiest one', () => {
    const weeks = activityWeeks(
      window(7, {
        '2026-12-09': { cards: 40 },
        '2026-12-10': { cards: 9, quizzes: 1 },
        '2026-12-11': { recalls: 1 },
        '2026-12-12': { cards: 25 },
      }),
    )
    const levels = Object.fromEntries(weeks.flat().flatMap((c) => (c ? [[c.date, c.level]] : [])))
    expect(levels).toMatchObject({
      '2026-12-09': 4,
      '2026-12-10': 1,
      '2026-12-11': 1,
      '2026-12-12': 3,
      '2026-12-13': 0,
    })
  })

  it('is empty without days', () => {
    expect(activityWeeks([])).toEqual([])
  })
})

describe('dayLabel', () => {
  it('names what was done on the day', () => {
    expect(dayLabel({ date: '2026-12-14', cards: 1, quizzes: 2, recalls: 1, sections: 3 })).toBe(
      'Mon, Dec 14: 1 card, 2 quizzes, 1 recall check, 3 sections read',
    )
    expect(dayLabel(empty('2026-12-13'))).toBe('Sun, Dec 13: nothing studied')
  })
})

describe('streakLine', () => {
  it('counts a streak, and says when today is still open', () => {
    const studiedToday = activity({ days: window(14, { '2026-12-15': { cards: 3 } }), streak: 4 })
    expect(streakLine(studiedToday)).toBe('4-day streak')
    expect(streakLine(activity({ streak: 3 }))).toBe('3-day streak, nothing yet today')
  })

  it('reads plainly for one day or none', () => {
    expect(
      streakLine(activity({ days: window(14, { '2026-12-15': { cards: 1 } }), streak: 1 })),
    ).toBe('Studied today')
    expect(streakLine(activity({ streak: 1 }))).toBe('Studied yesterday')
    expect(streakLine(activity({ lastStudied: '2026-12-02' }))).toBe('Last studied Dec 2')
  })

  it('marks a streak as long as the whole window', () => {
    expect(streakLine(activity({ streak: 14 }))).toBe('14+-day streak, nothing yet today')
  })
})

describe('summaries', () => {
  it('describe the grid and the last seven days', () => {
    const days = window(14, { '2026-12-02': { cards: 1 }, '2026-12-14': { recalls: 1 } })
    const a = activity({
      days,
      streak: 1,
      lastStudied: '2026-12-14',
      summary: { days: 1, reviews: 0, remembered: 0, quizQuestions: 0, quizRight: 0 },
    })
    expect(gridSummary(a)).toBe('Studied on 2 of the last 14 days. Studied yesterday.')
    expect(recentLine(a)).toBe('Studied 1 of the last 7 days')
  })

  it('give the last seven days in numbers, leaving out what was not done', () => {
    const days = window(14, {
      '2026-12-03': { cards: 50 },
      '2026-12-10': { cards: 20, sections: 1 },
      '2026-12-14': { cards: 5, recalls: 2 },
    })
    const figures = recentFigures(
      activity({
        days,
        summary: { days: 2, reviews: 8, remembered: 7, quizQuestions: 10, quizRight: 8 },
      }),
    )
    expect(figures.map((f) => `${f.value} ${f.label}`)).toEqual([
      '25 cards',
      '88% remembered',
      '8/10 quiz answers right',
      '2 recalls',
      '1 section read',
    ])
    expect(recentFigures(activity())).toEqual([])
  })
})

describe('moveDay', () => {
  const dates = [
    '2026-12-01',
    '2026-12-02',
    '2026-12-03',
    '2026-12-04',
    '2026-12-05',
    '2026-12-06',
    '2026-12-07',
    '2026-12-08',
    '2026-12-09',
  ]

  it('steps a day up and down and a week left and right, staying in the window', () => {
    expect(moveDay(dates, '2026-12-02', 'ArrowDown')).toBe('2026-12-03')
    expect(moveDay(dates, '2026-12-02', 'ArrowUp')).toBe('2026-12-01')
    expect(moveDay(dates, '2026-12-02', 'ArrowRight')).toBe('2026-12-09')
    expect(moveDay(dates, '2026-12-05', 'ArrowRight')).toBe('2026-12-09')
    expect(moveDay(dates, '2026-12-05', 'ArrowLeft')).toBe('2026-12-01')
    expect(moveDay(dates, '2026-12-01', 'ArrowUp')).toBe('2026-12-01')
    expect(moveDay(dates, '2026-12-05', 'Home')).toBe('2026-12-01')
    expect(moveDay(dates, '2026-12-05', 'End')).toBe('2026-12-09')
  })

  it('ignores other keys and days outside the window', () => {
    expect(moveDay(dates, '2026-12-05', 'Enter')).toBeNull()
    expect(moveDay(dates, '2026-11-30', 'ArrowDown')).toBeNull()
  })
})

describe('day detail text', () => {
  const section = {
    bookId: 'os',
    bookTitle: 'Operating Systems',
    chapter: 'ch06',
    file: 'ch06/01-disks.md',
    sectionTitle: 'Disks',
  }

  it('lists quiz scores in the order taken', () => {
    expect(quizScores([{ right: 3, questions: 4 }])).toBe('3/4')
    expect(
      quizScores([
        { right: 1, questions: 4 },
        { right: 3, questions: 4 },
        { right: 4, questions: 4 },
      ]),
    ).toBe('1/4, 3/4, then 4/4')
    expect(quizScores([])).toBe('')
  })

  it('names a section the book lost, and books only when there are several', () => {
    expect(sectionName(section)).toBe('Disks')
    expect(sectionName({ ...section, chapter: null, sectionTitle: null })).toBe(
      'A section no longer in the book',
    )
    const day = { date: '2026-12-09', decks: [], quizzes: [], recalls: [], sections: [] }
    expect(dayIsEmpty(day)).toBe(true)
    const oneBook = {
      ...day,
      recalls: [{ ...section, outcome: 'solid' as const }],
      sections: [section],
    }
    expect(dayIsEmpty(oneBook)).toBe(false)
    expect(dayShowsBooks(oneBook)).toBe(false)
    expect(dayShowsBooks({ ...oneBook, sections: [{ ...section, bookId: 'net' }] })).toBe(true)
    expect(dayHeading('2026-12-09')).toBe('Wed, Dec 9')
  })
})

describe('dayQuizPrompt', () => {
  const at = (file: string, title: string, bookId = 'os') => ({
    bookId,
    bookTitle: bookId === 'os' ? 'Operating Systems' : 'Networks',
    chapter: 'ch06',
    file,
    sectionTitle: title,
  })
  const blank = { date: '2026-12-14', decks: [], quizzes: [], recalls: [], sections: [] }

  it('puts the shakiest recalls first, keeps a section once with its last recall, and skips lost ones', () => {
    const day = {
      ...blank,
      sections: [
        at('ch06/01-disks.md', 'Disks'),
        at('ch06/02-files.md', 'Files'),
        { ...at('ch06/09-gone.md', 'Gone'), chapter: null, sectionTitle: null },
      ],
      recalls: [
        { ...at('ch06/02-files.md', 'Files'), outcome: 'shaky' as const },
        { ...at('ch06/03-raid.md', 'RAID'), outcome: 'solid' as const },
        { ...at('ch06/02-files.md', 'Files'), outcome: 'partial' as const },
      ],
      decks: [{ id: 'deck-1', title: 'Disk terms', cards: 24 }],
      quizzes: [
        {
          id: 'quiz-1',
          title: 'Files quiz',
          scores: [
            { right: 2, questions: 4 },
            { right: 4, questions: 4 },
          ],
        },
      ],
    }
    const { text, sections } = dayQuizPrompt(day)
    expect(text).toBe(
      [
        'Quiz me on what I studied on Mon, Dec 14.',
        'Sections:',
        '1. Files · recalled in part',
        '2. Disks · read for the first time',
        '3. RAID · recalled well',
        'Flashcards rated: Disk terms [deck-1] (24 cards)',
        'Quizzes taken: Files quiz [quiz-1] (2/4, then 4/4)',
      ].join('\n'),
    )
    expect(sections.map((s) => s.file)).toEqual([
      'ch06/02-files.md',
      'ch06/01-disks.md',
      'ch06/03-raid.md',
    ])
    expect(canQuizDay(day)).toBe(true)
  })

  it('names books when there are several and caps the sections', () => {
    const many = Array.from({ length: DAY_QUIZ_SECTIONS + 2 }, (_, i) =>
      at(`ch06/${i}.md`, `Part ${i}`, i === 0 ? 'net' : 'os'),
    )
    const { text, sections } = dayQuizPrompt({ ...blank, sections: many })
    expect(sections).toHaveLength(DAY_QUIZ_SECTIONS)
    expect(text).toContain('1. Part 0 (Networks) · read for the first time')
    expect(text).toContain('(2 more sections that day; leave them for now.)')
  })

  it('has nothing to quiz when every section left its book', () => {
    const lost = { ...at('ch06/09-gone.md', 'Gone'), chapter: null }
    expect(canQuizDay({ ...blank, sections: [lost] })).toBe(false)
    expect(canQuizDay(blank)).toBe(false)
    expect(canQuizDay({ ...blank, decks: [{ id: 'd', title: 'D', cards: 1 }] })).toBe(true)
  })
})
