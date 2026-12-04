import type { AnnotationDto } from '@corvus/shared'
import { describe, expect, it } from 'vitest'
import { adjacentSections, chapterAnnotations, chapterBlocks } from './chapter.logic.ts'

const mark = (over: Partial<AnnotationDto>): AnnotationDto => ({
  id: 'a1',
  sourceId: 'sp',
  path: 'ch06/01-disks.md',
  block: 'b111111',
  quote: null,
  tags: ['key'],
  note: '',
  createdAt: '2026-12-01T00:00:00Z',
  updatedAt: '2026-12-01T00:00:00Z',
  stale: false,
  ...over,
})

describe('chapterBlocks', () => {
  it('finds each block’s file and pages across the sections, skipping ones not loaded', () => {
    const disks = [
      '<!-- source: x.pdf, full-pdf-page: 270, book-page: 248 -->',
      '<!-- b:aaaaaa -->',
      '## Disks',
      '<!-- b:bbbbbb -->',
      'A platter.',
    ].join('\n')
    const structure = [
      '<!-- source: x.pdf, full-pdf-page: 272, book-page: 250 -->',
      '<!-- b:cccccc -->',
      'Block groups.',
    ].join('\n')
    const blocks = chapterBlocks([
      { file: 'ch06/01-disks.md', text: disks },
      { file: 'ch06/02-structure.md', text: structure },
      { file: 'ch06/03-later.md', text: undefined },
    ])
    expect([...blocks.files]).toEqual([
      ['baaaaaa', 'ch06/01-disks.md'],
      ['bbbbbbb', 'ch06/01-disks.md'],
      ['bcccccc', 'ch06/02-structure.md'],
    ])
    expect(blocks.bookPages.get('bbbbbbb')).toBe(248)
    expect(blocks.bookPages.get('bcccccc')).toBe(250)
    expect(blocks.pdfPages.get('bcccccc')).toBe(272)
  })
})

describe('chapterAnnotations', () => {
  it('keeps the marks on the chapter’s files, by block', () => {
    const marks = [
      mark({ id: 'a1', block: 'b1' }),
      mark({ id: 'a2', block: 'b1' }),
      mark({ id: 'a3', path: 'ch06/02-structure.md', block: 'b2' }),
      mark({ id: 'a4', path: 'ch07/01-other.md', block: 'b3' }),
    ]
    const byBlock = chapterAnnotations(marks, ['ch06/01-disks.md', 'ch06/02-structure.md'])
    expect([...byBlock.keys()]).toEqual(['b1', 'b2'])
    expect(byBlock.get('b1')?.map((m) => m.id)).toEqual(['a1', 'a2'])
  })
})

describe('adjacentSections', () => {
  it('goes from the contents to the first section and back', () => {
    expect(adjacentSections(-1, 3)).toEqual({ prev: null, next: 0 })
    expect(adjacentSections(0, 3)).toEqual({ prev: -1, next: 1 })
    expect(adjacentSections(2, 3)).toEqual({ prev: 1, next: null })
  })
})
