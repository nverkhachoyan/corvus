import type { BookTermDto } from '@corvus/shared/books'
import { describe, expect, it } from 'vitest'
import {
  confirmingLabel,
  DRILL_SIZE,
  drillLabel,
  dueTermsDrillPrompt,
  glossaryCount,
  glossaryGroups,
  shakyLabel,
  shakyToggleLabel,
  termDrillPrompt,
} from './termsPanel.logic.ts'

const term = (id: string, text: string, extra: Partial<BookTermDto> = {}): BookTermDto => ({
  id,
  term: text,
  definition: `${text} means something.`,
  chapter: 'ch01',
  file: 'ch01/01-basics.md',
  block: `b${id}`,
  createdAt: '2026-12-15T00:00:00.000Z',
  updatedAt: '2026-12-15T00:00:00.000Z',
  grasp: null,
  ...extra,
})

const book = {
  chapters: [
    {
      id: 'ch01',
      title: 'Chapter 1 · Basics',
      sections: [
        { file: 'ch01/01-basics.md', title: 'Basics' },
        { file: 'ch01/02-more.md', title: 'More basics' },
      ],
    },
    {
      id: 'ch02',
      title: 'Chapter 2 · Disks',
      sections: [{ file: 'ch02/01-disks.md', title: 'Disks' }],
    },
  ],
}

const terms = [
  term('a', 'thread', { file: 'ch01/02-more.md' }),
  term('b', 'Élan', { definition: 'Spirit and drive.' }),
  term('c', 'platter', { chapter: 'ch02', file: 'ch02/01-disks.md' }),
  term('d', 'orphan', { chapter: 'ch09', file: 'ch09/01-gone.md' }),
]

const shape = (groups: ReturnType<typeof glossaryGroups>) =>
  groups.map((g) => [g.title, g.current, g.terms.map((t) => [t.term, t.section])])

describe('glossaryGroups', () => {
  it('groups by chapter in book order, alphabetical within, unknown chapters last', () => {
    expect(shape(glossaryGroups(book, terms, '', 'ch01'))).toEqual([
      [
        'Chapter 1 · Basics',
        true,
        [
          ['Élan', 'Basics'],
          ['thread', 'More basics'],
        ],
      ],
      ['Chapter 2 · Disks', false, [['platter', 'Disks']]],
      ['ch09', false, [['orphan', null]]],
    ])
  })

  it('puts the chapter being read first', () => {
    expect(glossaryGroups(book, terms, '', 'ch02').map((g) => g.chapter)).toEqual([
      'ch02',
      'ch01',
      'ch09',
    ])
  })

  it('filters on the term or its definition, case and accents aside', () => {
    expect(
      glossaryGroups(book, terms, '  ELAN ', null).flatMap((g) => g.terms.map((t) => t.id)),
    ).toEqual(['b'])
    expect(
      glossaryGroups(book, terms, 'drive', null).flatMap((g) => g.terms.map((t) => t.id)),
    ).toEqual(['b'])
    expect(glossaryGroups(book, terms, 'zzz', 'ch01')).toEqual([])
  })
})

describe('glossaryCount', () => {
  it('counts the book, or what the filter shows', () => {
    expect(glossaryCount(1, 1, false)).toBe('1 key term in this book')
    expect(glossaryCount(7, 7, false)).toBe('7 key terms in this book')
    expect(glossaryCount(7, 2, true)).toBe('2 of 7 key terms')
  })
})

describe('termDrillPrompt', () => {
  it('lists each term with its definition and ref', () => {
    const { text, count } = termDrillPrompt('ostep', terms.slice(0, 2))
    expect(count).toBe(2)
    expect(text.split('\n')[0]).toBe('Test me on these key terms.')
    expect(text).toContain('1. thread: thread means something. (ostep:ch01/02-more.md#ba)')
    expect(text).toContain('2. Élan: Spirit and drive. (ostep:ch01/01-basics.md#bb)')
    expect(text).not.toContain('more terms after these')
  })

  it('asks about at most a round of terms and says how many are left', () => {
    const many = Array.from({ length: DRILL_SIZE + 3 }, (_, i) => term(`t${i}`, `term ${i}`))
    const { text, count } = termDrillPrompt('ostep', many)
    expect(count).toBe(DRILL_SIZE)
    expect(text).toContain(`${DRILL_SIZE}. term ${DRILL_SIZE - 1}:`)
    expect(text).not.toContain(`term ${DRILL_SIZE}:`)
    expect(text).toContain("(3 more terms after these; I'll ask again.)")
  })
})

describe('dueTermsDrillPrompt', () => {
  it('gives each due term the ref of its own book, missed ones first', () => {
    const testedAt = '2026-12-14T00:00:00.000Z'
    const due = (book: string, t: BookTermDto, last: 'muddled' | 'missed') => ({
      ...t,
      grasp: { last, tested: 1, slipped: 1, streak: 0, testedAt },
      bookId: book,
      bookTitle: book,
      chapterTitle: 'Chapter 1',
      dueAt: testedAt,
    })
    const { text, count } = dueTermsDrillPrompt([
      due('ostep', term('a', 'lock'), 'muddled'),
      due('sicp', term('b', 'closure'), 'missed'),
    ])
    expect(count).toBe(2)
    expect(text).toContain(
      '1. closure: closure means something. (sicp:ch01/01-basics.md#bb) [missed last time]',
    )
    expect(text).toContain(
      '2. lock: lock means something. (ostep:ch01/01-basics.md#ba) [muddled last time]',
    )
  })
})

describe('drillLabel', () => {
  it('names how many the drill takes', () => {
    expect(drillLabel(1)).toBe('Test me on this one')
    expect(drillLabel(5)).toBe('Test me on these 5')
    expect(drillLabel(DRILL_SIZE + 1)).toBe(`Test me on ${DRILL_SIZE} of these`)
  })
})

describe('shaky terms', () => {
  const tested = (last: 'knew' | 'muddled' | 'missed', slipped = 1, streak = 0) => ({
    grasp: { last, tested: 2, slipped, streak, testedAt: '2026-12-15T00:00:00.000Z' },
  })
  const graded = [
    term('a', 'thread', tested('knew', 0, 2)),
    term('b', 'mutex'),
    term('c', 'lock', tested('muddled')),
    term('d', 'race', tested('missed', 2)),
    term('e', 'fence', tested('knew', 1, 1)),
  ]

  it('labels the terms muddled or missed last time, and ones checking they stuck', () => {
    expect(graded.map(shakyLabel)).toEqual([
      null,
      null,
      'Muddled last time',
      'Missed last time',
      null,
    ])
    expect(graded.map(confirmingLabel)).toEqual([null, null, null, null, 'Checking it stuck'])
  })

  it('keeps only shaky terms when asked', () => {
    const groups = glossaryGroups(book, graded, '', 'ch01', true)
    expect(groups.flatMap((g) => g.terms.map((t) => t.term))).toEqual(['lock', 'race'])
    expect(glossaryGroups(book, graded, 'LOCK', 'ch01', true)[0]?.terms).toHaveLength(1)
    expect(glossaryGroups(book, graded, 'thread', 'ch01', true)).toEqual([])
  })

  it('drills missed, muddled, checking, untested, then known terms, marking each', () => {
    const lines = termDrillPrompt('bk', graded).text.split('\n').slice(2)
    expect(lines).toEqual([
      '1. race: race means something. (bk:ch01/01-basics.md#bd) [missed last time]',
      '2. lock: lock means something. (bk:ch01/01-basics.md#bc) [muddled last time]',
      '3. fence: fence means something. (bk:ch01/01-basics.md#be) [known last time, checking it stuck]',
      '4. mutex: mutex means something. (bk:ch01/01-basics.md#bb)',
      '5. thread: thread means something. (bk:ch01/01-basics.md#ba)',
    ])
    expect(shakyToggleLabel(2)).toBe('Shaky only (2)')
  })
})
