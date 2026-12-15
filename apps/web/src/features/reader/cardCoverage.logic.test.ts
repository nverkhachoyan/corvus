import { cardsPerFile, type PassageCardDto } from '@corvus/shared/artifacts'
import type { BookSectionDto } from '@corvus/shared/books'
import { describe, expect, it } from 'vitest'
import {
  CARD_ROUND,
  cardCoverage,
  coverageAction,
  coveragePrompt,
  coverageSentence,
  sectionCardsLabel,
} from './cardCoverage.logic.ts'

function card(overrides: Partial<PassageCardDto> = {}): PassageCardDto {
  return {
    file: 'ch06/01-disks.md',
    block: 'b1',
    deckId: 'd1',
    deckTitle: 'Disks',
    cardIndex: 0,
    front: 'Front',
    back: 'Back',
    state: 'review',
    dueAt: '2026-12-18T12:00:00Z',
    isDue: false,
    lapses: 0,
    ...overrides,
  }
}

function section(n: number): BookSectionDto {
  const file = `ch06/${String(n).padStart(2, '0')}-s.md`
  return { file, slug: `s${n}`, title: `Section ${n}`, block: `h${n}`, pages: null, anchors: [] }
}

describe('sectionCardsLabel', () => {
  it('names the count and the due ones, or nothing for a section without cards', () => {
    expect(sectionCardsLabel(undefined)).toBeNull()
    expect(sectionCardsLabel({ cards: 1, due: 0 })).toBe('1 card')
    expect(sectionCardsLabel({ cards: 3, due: 2 })).toBe('3 cards · 2 due')
  })
})

describe('chapter coverage', () => {
  const sections = [section(1), section(2), section(3)]

  it('says how much of the chapter has cards and offers the rest', () => {
    const some = cardCoverage(sections, cardsPerFile([card({ file: sections[1]?.file })]))
    expect(some.uncovered.map((s) => s.title)).toEqual(['Section 1', 'Section 3'])
    expect(coverageSentence(some)).toBe('Flashcards cover 1 of 3 sections.')
    expect(coverageAction(some)).toBe('Make cards for the other 2')

    const none = cardCoverage(sections, new Map())
    expect(coverageSentence(none)).toBe('No flashcards from this chapter yet.')
    expect(coverageAction(none)).toBe('Make cards for this chapter')

    const all = cardCoverage(sections, cardsPerFile(sections.map((s) => card({ file: s.file }))))
    expect(coverageSentence(all)).toBe('Flashcards cover all 3 sections.')
    expect(coverageAction(all)).toBeNull()

    const oneLeft = cardCoverage(
      sections,
      cardsPerFile(sections.slice(1).map((s) => card({ file: s.file }))),
    )
    expect(coverageAction(oneLeft)).toBe('Make cards for the other section')
  })

  it('asks for a round of sections at a time', () => {
    const short = coveragePrompt('Files', [section(1), section(3)])
    expect(short.text).toBe(
      'Make flashcards for the sections of Files that have none yet:\n1. Section 1\n2. Section 3',
    )
    expect(short.sections).toHaveLength(2)

    const many = Array.from({ length: CARD_ROUND + 3 }, (_, i) => section(i + 1))
    const long = coveragePrompt('Files', many)
    expect(long.sections).toHaveLength(CARD_ROUND)
    expect(long.text.split('\n').at(-1)).toBe("(3 more after these; I'll ask again.)")
  })
})
