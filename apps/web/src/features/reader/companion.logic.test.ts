import type { BookDto, ReadingProgressDto } from '@corvus/shared'
import { describe, expect, it } from 'vitest'
import { readingContext } from './companion.logic.ts'

const BOOK: BookDto = {
  id: 'sp',
  title: 'Book',
  author: '',
  fromPdf: false,
  chapters: [
    {
      id: 'ch06',
      title: 'Chapter 6',
      block: 'b1',
      pages: null,
      front: 'ch06/00-front.md',
      sections: [
        {
          file: 'ch06/01-disks.md',
          slug: 'disks',
          title: 'Disks',
          block: 'b2',
          pages: null,
          anchors: [],
        },
      ],
    },
  ],
}

const PROGRESS: ReadingProgressDto[] = [
  {
    chapter: 'ch06',
    lastFile: 'ch06/01-disks.md',
    block: 'b9',
    opened: ['ch06/01-disks.md'],
    scroll: {},
    updatedAt: '2026-12-01T00:00:00Z',
  },
]

const at = (section: string | null, block?: string) => ({
  bookId: 'sp',
  chapter: 'ch06',
  section,
  at: block ? { block } : null,
})

describe('readingContext', () => {
  it('names the open section and the paragraph at the top of the screen', () => {
    expect(readingContext(at('disks'), BOOK, PROGRESS)).toEqual({
      bookId: 'sp',
      chapter: 'ch06',
      section: 'ch06/01-disks.md',
      block: 'b9',
    })
  })

  it('prefers the paragraph a link landed on', () => {
    expect(readingContext(at('disks', 'b5'), BOOK, PROGRESS)?.block).toBe('b5')
  })

  it('has no section or paragraph on a chapter’s contents page, and nothing off a chapter', () => {
    expect(readingContext(at(null), BOOK, PROGRESS)).toEqual({
      bookId: 'sp',
      chapter: 'ch06',
      section: null,
      block: null,
    })
    expect(readingContext({ ...at(null), chapter: null }, BOOK, PROGRESS)).toBeNull()
    expect(readingContext(at('disks'), undefined, PROGRESS)).toBeNull()
  })
})
