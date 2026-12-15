import type { DueRecallDto, DueTermDto } from '@corvus/shared/books'
import { describe, expect, it } from 'vitest'
import {
  dailyReviewMeta,
  dueRecallMeta,
  dueTermMeta,
  sectionsToRecallTitle,
  showsBookTitles,
  termsToRevisitTitle,
} from './dueRecalls.logic.ts'

function item(overrides: Partial<DueRecallDto> = {}): DueRecallDto {
  return {
    chapter: 'ch06',
    file: 'ch06/01-disks.md',
    outcome: 'shaky',
    peeked: false,
    gaps: '',
    recalledAt: '2026-12-01T10:00:00.000Z',
    attempts: 1,
    dueAt: '2026-12-02T10:00:00.000Z',
    bookId: 'bk',
    bookTitle: 'Operating Systems',
    chapterTitle: 'Chapter 6: Files',
    sectionTitle: 'Disks',
    ...overrides,
  }
}

describe('due recall lines', () => {
  it('names the chapter and the last verdict, and the book when several books are due', () => {
    expect(dueRecallMeta(item(), false)).toBe('Chapter 6: Files · last recall was shaky')
    expect(dueRecallMeta(item({ outcome: 'solid', peeked: true }), true)).toBe(
      'Operating Systems · Chapter 6: Files · last recalled well, looking back',
    )
    expect(dueRecallMeta(item({ outcome: 'partial' }), false)).toBe(
      'Chapter 6: Files · last recalled in part',
    )
  })

  it('shows book titles only when the due sections come from more than one book', () => {
    expect(showsBookTitles([item(), item({ file: 'ch06/02-structure.md' })])).toBe(false)
    expect(showsBookTitles([item(), item({ bookId: 'other' })])).toBe(true)
  })

  it('counts due cards and sections for the Library', () => {
    expect(dailyReviewMeta(0, 0)).toBe('All caught up')
    expect(dailyReviewMeta(3, 0)).toBe('3 cards due')
    expect(dailyReviewMeta(1, 1)).toBe('1 card · 1 section due')
    expect(dailyReviewMeta(0, 2)).toBe('2 sections due')
    expect(dailyReviewMeta(0, 0, 1)).toBe('1 section to read')
    expect(dailyReviewMeta(0, 0, 3)).toBe('3 sections to read')
    expect(dailyReviewMeta(12, 2, 3)).toBe('12 cards · 2 sections due · 3 to read')
    expect(dailyReviewMeta(0, 0, 0, 1)).toBe('1 term due')
    expect(dailyReviewMeta(2, 1, 1, 3)).toBe('2 cards · 1 section · 3 terms due · 1 to read')
    expect(sectionsToRecallTitle(1)).toBe('1 section to recall')
    expect(sectionsToRecallTitle(4)).toBe('4 sections to recall')
  })
})

describe('due term lines', () => {
  const term = (overrides: Partial<DueTermDto> = {}): DueTermDto => ({
    id: 't1',
    term: 'Inode',
    definition: 'File metadata.',
    chapter: 'ch06',
    file: 'ch06/01-disks.md',
    block: 'b1',
    createdAt: '2026-12-01T10:00:00.000Z',
    updatedAt: '2026-12-01T10:00:00.000Z',
    grasp: {
      last: 'missed',
      tested: 2,
      slipped: 1,
      streak: 0,
      testedAt: '2026-12-01T10:00:00.000Z',
    },
    bookId: 'bk',
    bookTitle: 'Operating Systems',
    chapterTitle: 'Chapter 6: Files',
    dueAt: '2026-12-02T10:00:00.000Z',
    ...overrides,
  })

  it('names the chapter, how it went last time, and the book when several are due', () => {
    expect(dueTermMeta(term(), false)).toBe('Chapter 6: Files · missed last time')
    expect(
      dueTermMeta(
        term({
          grasp: {
            last: 'muddled',
            tested: 1,
            slipped: 1,
            streak: 0,
            testedAt: '2026-12-01T10:00:00.000Z',
          },
        }),
        true,
      ),
    ).toBe('Operating Systems · Chapter 6: Files · muddled last time')
    expect(
      dueTermMeta(
        term({
          grasp: {
            last: 'knew',
            tested: 2,
            slipped: 1,
            streak: 1,
            testedAt: '2026-12-01T10:00:00.000Z',
          },
        }),
        false,
      ),
    ).toBe('Chapter 6: Files · known last time, checking it stuck')
    expect(termsToRevisitTitle(1)).toBe('1 term to revisit')
    expect(termsToRevisitTitle(3)).toBe('3 terms to revisit')
  })
})
