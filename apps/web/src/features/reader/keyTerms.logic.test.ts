import type { BookTermDto } from '@corvus/shared/books'
import { describe, expect, it } from 'vitest'
import {
  chapterTerms,
  findTermsPrompt,
  shakyNote,
  termCardsPrompt,
  termSpans,
  termsSentence,
} from './keyTerms.logic.ts'

const term = (id: string, text: string, extra: Partial<BookTermDto> = {}): BookTermDto => ({
  id,
  term: text,
  definition: `${text} means something.`,
  chapter: 'ch06',
  file: 'ch06/01-disks.md',
  block: 'b123456',
  createdAt: '2026-12-15T00:00:00.000Z',
  updatedAt: '2026-12-15T00:00:00.000Z',
  grasp: null,
  ...extra,
})

const cut = (pieces: string[], span: ReturnType<typeof termSpans>[number]) => {
  const first = pieces[span.start.piece] ?? ''
  if (span.start.piece === span.end.piece) return first.slice(span.start.offset, span.end.offset)
  return first.slice(span.start.offset) + (pieces[span.end.piece] ?? '').slice(0, span.end.offset)
}

describe('termSpans', () => {
  it('marks the first whole-word use of each term, plurals included', () => {
    const pieces = ['Each file has an ', 'Inode', '. Two inodes; a disk has platters, not boxes.']
    const spans = termSpans(pieces, [
      term('i', 'inode'),
      term('p', 'Platter'),
      term('b', 'box'),
      term('d', 'is'),
    ])
    expect(spans.map((s) => [s.id, cut(pieces, s)])).toEqual([
      ['i', 'Inode'],
      ['p', 'platters'],
      ['b', 'boxes'],
    ])
  })

  it('ignores case, accents and line breaks, and spans text nodes', () => {
    const pieces = ['the page\n  ', 'fault handler; a caf', 'é crème']
    const spans = termSpans(pieces, [term('f', 'Page Fault'), term('c', 'cafe creme')])
    expect(spans.map((s) => [s.id, cut(pieces, s)])).toEqual([
      ['f', 'page\n  fault'],
      ['c', 'café crème'],
    ])
  })

  it('lets the longer term win where two overlap', () => {
    const pieces = ['A page fault, then a page.']
    const spans = termSpans(pieces, [term('p', 'page'), term('f', 'page fault')])
    expect(spans.map((s) => [s.id, cut(pieces, s)])).toEqual([
      ['f', 'page fault'],
      ['p', 'page'],
    ])
  })

  it('skips terms inside longer words and one-letter terms', () => {
    expect(termSpans(['Reinodes and inodex.'], [term('i', 'inode'), term('x', 'x')])).toEqual([])
  })
})

describe('key term prompts', () => {
  const chapter = {
    id: 'ch06',
    title: 'Chapter 6: Files',
    sections: Array.from({ length: 10 }, (_, i) => ({
      file: `ch06/${i}.md`,
      slug: `s${i}`,
      anchors: [],
      title: `S${i}`,
      block: `b00000${i}`,
      pages: null,
    })),
  }

  it('lists a chapter terms and says how many', () => {
    expect(chapterTerms([term('a', 'A'), term('b', 'B', { chapter: 'ch07' })], chapter)).toEqual([
      term('a', 'A'),
    ])
    expect(termsSentence(0)).toBe('No key terms from this chapter yet.')
    expect(termsSentence(1)).toBe('1 key term from this chapter.')
    expect(termsSentence(3)).toBe('3 key terms from this chapter.')
  })

  it('asks for terms a round of sections at a time, naming the saved ones', () => {
    const { text, files } = findTermsPrompt(chapter, [term('i', 'inode', { file: 'ch06/0.md' })])
    expect(text).toBe(
      "Find the key terms in Chapter 6: Files.\nAlready saved: inode.\n(2 more sections after these; I'll ask again.)",
    )
    expect(files).toEqual([
      'ch06/1.md',
      'ch06/2.md',
      'ch06/3.md',
      'ch06/4.md',
      'ch06/5.md',
      'ch06/6.md',
      'ch06/7.md',
      'ch06/8.md',
    ])
    expect(findTermsPrompt({ ...chapter, sections: chapter.sections.slice(0, 2) }, [])).toEqual({
      text: 'Find the key terms in Chapter 6: Files.',
      files: ['ch06/0.md', 'ch06/1.md'],
    })
  })

  it('asks for cards with each term, definition and passage', () => {
    expect(termCardsPrompt('bk', [term('i', 'Inode')])).toBe(
      'Make flashcards from these key terms:\n1. Inode: Inode means something. (bk:ch06/01-disks.md#b123456)',
    )
  })
})

describe('shakyNote', () => {
  const grasp = (
    last: 'knew' | 'muddled' | 'missed',
    tested: number,
    slipped: number,
    streak = 0,
  ) => ({
    grasp: { last, tested, slipped, streak, testedAt: '2026-12-15T00:00:00.000Z' },
  })

  it('speaks up when the term was muddled or missed last time, or known since slipping', () => {
    expect(shakyNote(term('a', 'inode'))).toBeNull()
    expect(shakyNote(grasp('knew', 2, 0, 2))).toBeNull()
    expect(shakyNote(grasp('knew', 4, 1, 3))).toBeNull()
    expect(shakyNote(grasp('knew', 3, 1, 1))).toBe(
      'You knew it when last tested, after slipping before. It comes back to check it stuck.',
    )
    expect(shakyNote(grasp('muddled', 1, 1))).toBe('You muddled it when last tested.')
    expect(shakyNote(grasp('missed', 3, 2))).toBe(
      'You couldn’t name it when last tested (2 of 3 times).',
    )
  })
})
