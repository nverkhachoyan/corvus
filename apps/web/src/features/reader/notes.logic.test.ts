import type { AnnotationDto, BookDto } from '@corvus/shared/books'
import { describe, expect, it } from 'vitest'
import { placeLabel, tagCounts } from './notes.logic.ts'

const note = (tags: string[]): AnnotationDto => ({
  id: tags.join(),
  sourceId: 'bk',
  path: 'ch06/01-disks.md',
  block: 'b111111',
  quote: null,
  tags,
  note: '',
  createdAt: '',
  updatedAt: '',
  stale: false,
})

describe('tagCounts', () => {
  it('counts tags, most used first', () => {
    expect(tagCounts([note(['key', 'confused']), note(['key'])])).toEqual([
      { tag: 'key', count: 2 },
      { tag: 'confused', count: 1 },
    ])
  })
})

describe('placeLabel', () => {
  const book: BookDto = {
    id: 'bk',
    title: 'B',
    author: '',
    fromPdf: false,
    chapters: [
      {
        id: 'ch06',
        title: 'Chapter 6: Files',
        block: 'b1',
        pages: '',
        front: 'ch06/00-front.md',
        sections: [
          {
            file: 'ch06/01-disks.md',
            slug: 'disks',
            title: 'Disks',
            block: 'b2',
            pages: '',
            anchors: [],
          },
        ],
      },
    ],
  }

  it('names the chapter and section', () => {
    expect(placeLabel(book, 'ch06/01-disks.md')).toBe('Chapter 6: Files · Disks')
    expect(placeLabel(book, 'ch06/00-front.md')).toBe('Chapter 6: Files')
    expect(placeLabel(undefined, 'x.md')).toBe('x.md')
  })
})
